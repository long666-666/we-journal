import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { readGenerationLimits } from './generationSettings.mjs'
import { readJournalSelection, readReviewCandidates, runJournalJob } from './journalModel.mjs'
import { readPortraitMemories } from './journalPortraits.mjs'
import { failure, isLocalRequest, jsonBody, reply } from './modelConnection.mjs'

const namespace = '/api/journal/jobs'
const storage = new URL('../.wejourney/', import.meta.url)
const databasePath = process.env.WEJOURNEY_JOURNAL_JOBS_DB
  ? resolve(process.env.WEJOURNEY_JOURNAL_JOBS_DB)
  : fileURLToPath(new URL('journal-jobs.sqlite', storage))
const uploadBytes = 4 * 1024 * 1024
const uploadRows = 500
const maxJobRows = 150_000
const leaseDuration = 20_000
const leasePollInterval = 3_000

let database
let timer
let scheduled = false
let activeRun

function store() {
  if (database) return database
  mkdirSync(dirname(databasePath), { recursive: true, mode: 0o700 })
  const db = new DatabaseSync(databasePath)
  try {
    db.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS journal_jobs (
        id TEXT PRIMARY KEY,
        contact_id TEXT NOT NULL,
        contact_name TEXT NOT NULL,
        range_start TEXT NOT NULL,
        range_end TEXT NOT NULL,
        status TEXT NOT NULL,
        received INTEGER NOT NULL DEFAULT 0,
        expected_messages INTEGER,
        max_events INTEGER NOT NULL,
        phase TEXT,
        completed INTEGER,
        total INTEGER,
        error TEXT,
        result TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        run_token TEXT,
        lease_until INTEGER
      );
      CREATE INDEX IF NOT EXISTS journal_jobs_contact ON journal_jobs (contact_id, updated_at);
      CREATE INDEX IF NOT EXISTS journal_jobs_queue ON journal_jobs (status, created_at);
      CREATE TABLE IF NOT EXISTS journal_portrait_context (
        job_id TEXT PRIMARY KEY REFERENCES journal_jobs (id) ON DELETE CASCADE,
        memories TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS journal_reviews (
        job_id TEXT PRIMARY KEY REFERENCES journal_jobs (id) ON DELETE CASCADE,
        candidate_limit INTEGER NOT NULL,
        candidate_count INTEGER,
        candidates TEXT,
        selection TEXT
      );
      CREATE TABLE IF NOT EXISTS journal_messages (
        job_id TEXT NOT NULL REFERENCES journal_jobs (id) ON DELETE CASCADE,
        position INTEGER NOT NULL,
        id TEXT NOT NULL,
        at TEXT NOT NULL,
        sender TEXT NOT NULL,
        text TEXT NOT NULL,
        PRIMARY KEY (job_id, position),
        UNIQUE (job_id, id)
      );
      CREATE TABLE IF NOT EXISTS journal_checkpoints (
        job_id TEXT NOT NULL REFERENCES journal_jobs (id) ON DELETE CASCADE,
        key TEXT NOT NULL,
        value TEXT NOT NULL,
        PRIMARY KEY (job_id, key)
      );
    `)
  } catch (error) {
    db.close()
    throw error
  }
  database = db
  return db
}

function transaction(action) {
  const db = store()
  db.exec('BEGIN IMMEDIATE')
  try {
    const value = action(db)
    db.exec('COMMIT')
    return value
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

function readJob(id) {
  const row = store().prepare(`
    SELECT j.*, r.candidate_limit, r.candidate_count FROM journal_jobs j
    LEFT JOIN journal_reviews r ON r.job_id = j.id WHERE j.id = ?
  `).get(id)
  if (!row) throw failure(404, '找不到这个回忆册任务。')
  return row
}

// Snapshot at submission, independently of checkpoints. Resuming after a
// provider failure should use the same history even if the user edited it.
function portraitSnapshot(id) {
  return store().prepare('SELECT memories FROM journal_portrait_context WHERE job_id = ?').get(id)?.memories ?? '[]'
}

// Use reserved states for review work so older local preview processes that
// still share the queue cannot accidentally write unconfirmed chapters.
const stage = (row, state) => row.candidate_limit ? 'review_' + state : state
const publicStatus = status => status.replace(/^review_/, '')

function snapshot(row, includeResult = true) {
  const review = row.candidate_limit ? {
    review: true, candidateLimit: row.candidate_limit, candidateCount: row.candidate_count ?? undefined,
  } : {}
  if (includeResult && row.status === 'awaiting_selection') {
    review.candidates = JSON.parse(store().prepare('SELECT candidates FROM journal_reviews WHERE job_id = ?').get(row.id).candidates)
  }
  return {
    id: row.id,
    contact: { id: row.contact_id, name: row.contact_name },
    range: { start: row.range_start, end: row.range_end },
    status: publicStatus(row.status),
    ...review,
    received: row.received,
    expectedMessages: row.expected_messages,
    maxEvents: row.max_events,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    phase: row.phase ?? undefined,
    completed: row.completed ?? undefined,
    total: row.total ?? undefined,
    error: row.error ?? undefined,
    result: includeResult && row.result ? JSON.parse(row.result) : undefined,
  }
}

function textWithin(value, limit) {
  const text = typeof value === 'string' ? value.trim() : ''
  return text && text.length <= limit ? text : null
}

function validDay(day) {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return false
  const date = new Date(day + 'T00:00:00Z')
  return Number.isFinite(date.valueOf()) && date.toISOString().startsWith(day + 'T')
}

async function createJob(input, review = false) {
  const contactId = textWithin(input?.contact?.id, 512)
  const name = textWithin(input?.contact?.name, 200)
  const { start, end } = input?.range ?? {}
  const expected = input?.expectedMessages ?? null
  if (!contactId || !name || !validDay(start) || !validDay(end) || start > end) {
    throw failure(400, '请指定有效的联系人和聊天日期范围。')
  }
  if (expected !== null) validateMessageCount(expected)
  const portrait = JSON.stringify(readPortraitMemories(input.portraitMemories, end))

  const maxEvents = input.maxEvents === undefined ? (await readGenerationLimits()).maxEvents : input.maxEvents
  if (!Number.isSafeInteger(maxEvents) || maxEvents < 1 || maxEvents > 60) {
    throw failure(400, '选材事件数上限必须是 1 至 60 之间的整数。')
  }
  // The candidate budget is distinct from the number of chapters to write.
  const candidateLimit = Math.max(12, maxEvents * 2)
  if (input.reuseEvents !== undefined && (!review || input.review === false)) {
    throw failure(400, '只有先选材再成册时才能复用历史清单。')
  }
  const reused = input.reuseEvents === undefined ? null :
    JSON.stringify(readReviewCandidates(input.reuseEvents, candidateLimit, contactId))

  return transaction((db) => {
    const existing = db.prepare(`
      SELECT j.*, r.candidate_limit, r.candidate_count FROM journal_jobs j
      LEFT JOIN journal_reviews r ON r.job_id = j.id
      WHERE contact_id = ? AND range_start = ? AND range_end = ? AND max_events = ?
        AND status IN ('uploading', 'queued', 'running', 'review_uploading', 'review_queued', 'review_running', 'awaiting_selection')
      ORDER BY created_at DESC LIMIT 1
    `).get(contactId, start, end, maxEvents)
    if (existing) {
      if (Boolean(existing.candidate_limit) !== review) {
        throw failure(409, '该日期已有另一种模式的任务。请先完成或取消原任务。')
      }
      if (portraitSnapshot(existing.id) !== portrait) {
        throw failure(409, '该日期的任务使用了另一份人物背景。请等待原任务完成，或取消后再用新背景生成。')
      }
      if (review && (reused !== null || existing.status === 'review_uploading')) {
        const current = db.prepare('SELECT candidates FROM journal_reviews WHERE job_id = ?').get(existing.id)
        if (current.candidates !== reused) {
          throw failure(409, '该日期已有另一份选材清单。请先完成或取消原任务。')
        }
      }
      if (expected !== null) {
        if (existing.received > expected || (existing.expected_messages !== null && existing.expected_messages !== expected)) {
          throw failure(409, '该日期已有一个使用不同聊天条数的任务，请先处理已有任务。')
        }
        if (existing.expected_messages === null) {
          db.prepare('UPDATE journal_jobs SET expected_messages = ?, updated_at = ? WHERE id = ?')
            .run(expected, new Date().toISOString(), existing.id)
          return { created: false, job: snapshot(readJob(existing.id)) }
        }
      }
      return { created: false, job: snapshot(existing) }
    }

    const id = randomUUID()
    const now = new Date().toISOString()
    db.prepare(`
      INSERT INTO journal_jobs (id, contact_id, contact_name, range_start, range_end, max_events, expected_messages, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, contactId, name, start, end, maxEvents, expected, review ? 'review_uploading' : 'uploading', now, now)
    if (review) {
      // A null count means the list has not yet been checked against the upload.
      db.prepare('INSERT INTO journal_reviews (job_id, candidate_limit, candidates) VALUES (?, ?, ?)')
        .run(id, candidateLimit, reused)
    }
    if (portrait !== '[]') {
      db.prepare('INSERT INTO journal_portrait_context (job_id, memories) VALUES (?, ?)').run(id, portrait)
    }
    return { created: true, job: snapshot(readJob(id)) }
  })
}

function listJobs(contactId) {
  if (contactId !== null && !textWithin(contactId, 512)) throw failure(400, '联系人编号无效。')
  const fields = 'id, contact_id, contact_name, range_start, range_end, status, received, expected_messages, max_events, phase, completed, total, error, created_at, updated_at, r.candidate_limit, r.candidate_count'
  const source = `SELECT ${fields} FROM journal_jobs LEFT JOIN journal_reviews r ON r.job_id = journal_jobs.id`
  const jobs = contactId === null
    ? store().prepare(`${source} ORDER BY updated_at DESC, id LIMIT 50`).all()
    : store().prepare(`${source} WHERE contact_id = ? ORDER BY updated_at DESC, id LIMIT 50`).all(contactId)
  return { jobs: jobs.map(job => snapshot(job, false)) }
}

function readUploadRows(input, job) {
  const { offset, messages } = input ?? {}
  if (!Number.isSafeInteger(offset) || offset < 0 || !Array.isArray(messages) || !messages.length) {
    throw failure(400, '请提供聊天分段的起始位置和消息。')
  }
  if (messages.length > uploadRows) throw failure(413, `每段最多上传 ${uploadRows} 条消息。`)
  if (offset + messages.length > maxJobRows) {
    throw failure(413, `单个回忆册任务最多接收 ${maxJobRows.toLocaleString('zh-CN')} 条消息。`)
  }
  if (job.expected_messages !== null && offset + messages.length > job.expected_messages) {
    throw failure(409, `该分段超过任务登记的 ${job.expected_messages} 条消息。`)
  }
  const ids = new Set()
  const rows = messages.map((row) => {
    const id = textWithin(row?.id, 512)
    const at = row?.at
    const day = typeof at === 'string' ? at.slice(0, 10) : ''
    const validTime = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2})?(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})?$/i.test(at)
    if (!id || ids.has(id) || !validDay(day) || !validTime || !Number.isFinite(Date.parse(at)) ||
        day < job.range_start || day > job.range_end || !['self', 'other'].includes(row.sender) ||
        typeof row.text !== 'string' || !row.text.trim()) {
      throw failure(400, '聊天分段含有无效、重复或超出所选日期范围的消息。')
    }
    ids.add(id)
    return { id, at, sender: row.sender, text: row.text }
  })
  return { offset, rows }
}

function upload(id, input) {
  return transaction((db) => {
    const job = readJob(id)
    const { offset, rows } = readUploadRows(input, job)
    if (offset < job.received) {
      const stored = db.prepare(`
        SELECT id, at, sender, text FROM journal_messages
        WHERE job_id = ? AND position >= ? AND position < ? ORDER BY position
      `).all(id, offset, offset + rows.length)
      const matches = stored.length === rows.length && stored.every((row, index) =>
        row.id === rows[index].id && row.at === rows[index].at && row.sender === rows[index].sender && row.text === rows[index].text)
      if (!matches) throw failure(409, `该分段与已上传的聊天不一致，已接收 ${job.received} 条。`)
      return snapshot(job)
    }

    if (publicStatus(job.status) !== 'uploading') throw failure(409, '该任务已经结束上传。')
    if (offset !== job.received) throw failure(409, `请从第 ${job.received + 1} 条消息继续上传。`)
    const find = db.prepare('SELECT 1 FROM journal_messages WHERE job_id = ? AND id = ?')
    const insert = db.prepare('INSERT INTO journal_messages (job_id, position, id, at, sender, text) VALUES (?, ?, ?, ?, ?, ?)')
    for (const [index, row] of rows.entries()) {
      if (find.get(id, row.id)) throw failure(409, '该分段的消息编号已上传。')
      insert.run(id, offset + index, row.id, row.at, row.sender, row.text)
    }
    db.prepare('UPDATE journal_jobs SET received = ?, updated_at = ? WHERE id = ?')
      .run(offset + rows.length, new Date().toISOString(), id)
    return snapshot(readJob(id))
  })
}

function validateMessageCount(expected) {
  if (!Number.isSafeInteger(expected) || expected < 1) throw failure(400, '请提供预期的消息条数。')
  if (expected > maxJobRows) throw failure(413, `单个回忆册任务最多接收 ${maxJobRows.toLocaleString('zh-CN')} 条消息。`)
}

function enqueue(id, expected) {
  validateMessageCount(expected)
  return transaction((db) => {
    const job = readJob(id)
    if (job.expected_messages !== null && job.expected_messages !== expected) {
      throw failure(409, '聊天条数与首次提交不一致。')
    }
    if (publicStatus(job.status) !== 'uploading') {
      if (job.expected_messages === expected && job.status !== 'cancelled') return snapshot(job)
      throw failure(409, '该任务无法开始，或消息条数与首次提交不一致。')
    }
    if (job.received !== expected) throw failure(409, `只收到 ${job.received} 条消息，请上传完整后再开始分析。`)
    const saved = job.candidate_limit && db.prepare('SELECT candidates FROM journal_reviews WHERE job_id = ?').get(id)
    if (saved?.candidates) {
      // Look up only the cited messages, even for very large uploads. Never
      // queue another paid analysis if the saved list has gone stale.
      const find = db.prepare('SELECT 1 FROM journal_messages WHERE job_id = ? AND id = ?')
      const candidates = readReviewCandidates(JSON.parse(saved.candidates), job.candidate_limit, job.contact_id,
        { has: sourceId => Boolean(find.get(id, sourceId)) })
      const count = candidates.length
      db.prepare('UPDATE journal_reviews SET candidate_count = ? WHERE job_id = ?').run(count, id)
      db.prepare(`
        UPDATE journal_jobs SET status = 'awaiting_selection', expected_messages = ?, phase = 'selection',
          completed = ?, total = ?, updated_at = ? WHERE id = ?
      `).run(expected, count, count, new Date().toISOString(), id)
      return snapshot(readJob(id))
    }
    db.prepare(`UPDATE journal_jobs SET status = ?, expected_messages = ?, updated_at = ? WHERE id = ?`)
      .run(stage(job, 'queued'), expected, new Date().toISOString(), id)
    return snapshot(readJob(id))
  })
}

function retry(id) {
  return transaction((db) => {
    const job = readJob(id)
    if (['queued', 'running'].includes(publicStatus(job.status))) return snapshot(job)
    if (!['failed', 'partial'].includes(publicStatus(job.status))) throw failure(409, '只有分析中断的任务可以续跑。')
    db.prepare(`
      UPDATE journal_jobs SET status = ?, error = NULL, updated_at = ? WHERE id = ?
    `).run(stage(job, 'queued'), new Date().toISOString(), id)
    return snapshot(readJob(id))
  })
}

function confirmSelection(id, input) {
  return transaction((db) => {
    const job = readJob(id)
    if (publicStatus(job.status) === 'uploading') throw failure(409, '请先完成聊天上传和清单校验。')
    const review = db.prepare('SELECT candidates, selection FROM journal_reviews WHERE job_id = ?').get(id)
    const completed = job.status === 'completed' && job.result && review ? JSON.parse(job.result) : null
    const candidates = completed?.events ?? (review?.candidates && JSON.parse(review.candidates))
    if (!candidates?.length) throw failure(409, '此任务没有可确认的选材清单。')
    const selection = readJournalSelection(input?.selection, candidates, job.max_events)
    const serialized = JSON.stringify(selection)
    if (job.status !== 'awaiting_selection') {
      // A dropped HTTP response must never enqueue the same paid work twice.
      if (serialized === (review.selection ?? JSON.stringify(completed?.selection))) return snapshot(job)
      throw failure(409, '这份清单已确认，不能再次修改。请刷新查看当前进度。')
    }
    db.prepare('UPDATE journal_reviews SET selection = ? WHERE job_id = ?').run(serialized, id)
    db.prepare(`
      UPDATE journal_jobs SET status = 'review_queued', phase = 'draft', completed = 0, total = NULL, updated_at = ?
      WHERE id = ?
    `).run(new Date().toISOString(), id)
    return snapshot(readJob(id))
  })
}

function cancel(id) {
  const job = transaction((db) => {
    const current = readJob(id)
    if (current.status === 'cancelled') return snapshot(current)
    if (current.status === 'completed') throw failure(409, '该任务已生成回忆册。')
    db.prepare(`
      UPDATE journal_jobs
      SET status = 'cancelled', error = NULL, run_token = NULL, lease_until = NULL, updated_at = ?
      WHERE id = ?
    `).run(new Date().toISOString(), id)
    releaseInputs(db, id)
    return snapshot(readJob(id))
  })
  if (activeRun?.id === id) activeRun.controller.abort()
  return job
}

function releaseInputs(db, id) {
  db.prepare('UPDATE journal_reviews SET candidates = NULL, selection = NULL WHERE job_id = ?').run(id)
  db.prepare('DELETE FROM journal_portrait_context WHERE job_id = ?').run(id)
  db.prepare('DELETE FROM journal_messages WHERE job_id = ?').run(id)
  db.prepare('DELETE FROM journal_checkpoints WHERE job_id = ?').run(id)
}

function claim() {
  const now = Date.now()
  const db = store()
  if (db.prepare("SELECT 1 FROM journal_jobs WHERE status IN ('running', 'review_running') AND lease_until > ? LIMIT 1").get(now) ||
      !db.prepare("SELECT 1 FROM journal_jobs WHERE status IN ('running', 'queued', 'review_running', 'review_queued') LIMIT 1").get()) return null

  return transaction((db) => {
    if (db.prepare("SELECT 1 FROM journal_jobs WHERE status IN ('running', 'review_running') AND lease_until > ? LIMIT 1").get(now)) return null
    const candidate = db.prepare(`
      SELECT id FROM journal_jobs WHERE status IN ('running', 'queued', 'review_running', 'review_queued') ORDER BY created_at, id LIMIT 1
    `).get()
    if (!candidate) return null
    db.prepare(`
      UPDATE journal_jobs SET status = CASE WHEN status IN ('review_running', 'review_queued')
        THEN 'review_running' ELSE 'running' END, run_token = ?, lease_until = ?, updated_at = ? WHERE id = ?
    `).run(randomUUID(), now + leaseDuration, new Date(now).toISOString(), candidate.id)
    return readJob(candidate.id)
  })
}

function assertOwned(result, controller) {
  if (result.changes !== 1) controller.abort()
  controller.signal.throwIfAborted()
}

async function execute(job, controller) {
  const db = store()
  const { id, run_token: token } = job
  const checkpoint = {
    get(key) {
      controller.signal.throwIfAborted()
      const value = db.prepare('SELECT value FROM journal_checkpoints WHERE job_id = ? AND key = ?').get(id, key)
      return value ? JSON.parse(value.value) : undefined
    },
    set(key, value) {
      controller.signal.throwIfAborted()
      assertOwned(db.prepare(`
        INSERT INTO journal_checkpoints (job_id, key, value)
        SELECT id, ?, ? FROM journal_jobs WHERE id = ? AND status IN ('running', 'review_running') AND run_token = ?
        ON CONFLICT (job_id, key) DO UPDATE SET value = excluded.value
      `).run(key, JSON.stringify(value), id, token), controller)
    },
  }

  try {
    const messages = db.prepare('SELECT id, at, sender, text FROM journal_messages WHERE job_id = ? ORDER BY at, position').all(id)
    let review
    if (job.candidate_limit) {
      const saved = db.prepare('SELECT candidates, selection FROM journal_reviews WHERE job_id = ?').get(id)
      review = { candidateLimit: job.candidate_limit }
      if (saved.candidates || saved.selection) {
        review.candidates = JSON.parse(saved.candidates)
        review.selection = JSON.parse(saved.selection)
      }
    }
    const result = await runJournalJob({
      contact: { id: job.contact_id, name: job.contact_name },
      portraitMemories: JSON.parse(portraitSnapshot(id)),
      messages,
      review,
      signal: controller.signal,
      checkpoint,
      limits: { maxEvents: job.max_events },
      onProgress({ phase, completed, total }) {
        controller.signal.throwIfAborted()
        assertOwned(db.prepare(`
          UPDATE journal_jobs SET phase = ?, completed = ?, total = ?, updated_at = ?
          WHERE id = ? AND status IN ('running', 'review_running') AND run_token = ?
        `).run(phase, completed, total, new Date().toISOString(), id, token), controller)
      },
    })
    controller.signal.throwIfAborted()
    if (result.candidates) {
      transaction(db => {
        const count = result.candidates.length
        assertOwned(db.prepare(`
          UPDATE journal_jobs
          SET status = 'awaiting_selection', phase = 'selection', completed = ?, total = ?,
            updated_at = ?, run_token = NULL, lease_until = NULL
          WHERE id = ? AND status = 'review_running' AND run_token = ?
        `).run(count, count, new Date().toISOString(), id, token), controller)
        db.prepare('UPDATE journal_reviews SET candidates = ?, candidate_count = ? WHERE job_id = ?')
          .run(JSON.stringify(result.candidates), count, id)
      })
      return
    }
    const serialized = JSON.stringify(result)
    transaction((db) => {
      assertOwned(db.prepare(`
        UPDATE journal_jobs
        SET status = 'completed', result = ?, updated_at = ?, run_token = NULL, lease_until = NULL
        WHERE id = ? AND status IN ('running', 'review_running') AND run_token = ?
      `).run(serialized, new Date().toISOString(), id, token), controller)
      releaseInputs(db, id)
    })
  } catch (error) {
    if (controller.signal.aborted) return
    const partial = error?.status !== 422 && Boolean(db.prepare('SELECT 1 FROM journal_checkpoints WHERE job_id = ? LIMIT 1').get(id))
    const message = error?.status && textWithin(error.message, 500)
    db.prepare(`
      UPDATE journal_jobs
      SET status = ?, error = ?, updated_at = ?, run_token = NULL, lease_until = NULL
      WHERE id = ? AND status IN ('running', 'review_running') AND run_token = ?
    `).run(stage(job, partial ? 'partial' : 'failed'), message || '分析暂时中断，请重试。', new Date().toISOString(), id, token)
  }
}

function tick() {
  if (activeRun) {
    const { id, token, controller } = activeRun
    if (!controller.signal.aborted) {
      const renewed = store().prepare(`
        UPDATE journal_jobs SET lease_until = ? WHERE id = ? AND status IN ('running', 'review_running') AND run_token = ?
      `).run(Date.now() + leaseDuration, id, token)
      if (renewed.changes !== 1) controller.abort()
    }
    return
  }

  const job = claim()
  if (!job) return
  const controller = new AbortController()
  activeRun = { id: job.id, token: job.run_token, controller }
  void execute(job, controller).catch(() => {
    console.error('[回忆册] 无法保存后台任务状态。')
  }).finally(() => {
    activeRun = undefined
    wake()
  })
}

function safeTick() {
  try {
    tick()
  } catch {
    console.error('[回忆册] 无法访问本地后台任务数据库。')
  }
}

function wake() {
  if (scheduled) return
  scheduled = true
  setImmediate(() => {
    scheduled = false
    safeTick()
  })
}

export function startJournalJobs() {
  if (timer) return
  timer = setInterval(safeTick, leasePollInterval)
  timer.unref()
  wake()
}

function readRequest(req, uploading = false, creating = false) {
  return jsonBody(req, uploading ? uploadBytes : creating ? 1024 * 1024 : 4096, {
    contentType: '请发送 JSON 回忆册任务数据。',
    limit: uploading ? '聊天分段超过 4 MiB，请拆为更小的分段上传。' : '回忆册任务数据过长。',
    json: '回忆册任务的 JSON 格式无效。',
  })
}

export async function journalJobsMiddleware(req, res, next) {
  const [pathname, query] = (req.url ?? '/').split('?', 2)
  if (pathname !== namespace && !pathname.startsWith(namespace + '/')) return next()
  if (!isLocalRequest(req)) return reply(res, 403, { error: '请在本机打开应用后管理回忆册任务。' })

  const path = pathname.slice(namespace.length + 1)
  const review = path === 'review'
  const [id, action, ...extra] = (review ? '' : path).split('/')
  if ((!review && path && !/^[0-9a-f-]{36}$/.test(id)) || extra.length ||
      (action !== undefined && !['messages', 'start', 'retry', 'cancel', 'confirm'].includes(action))) {
    return reply(res, 404, { error: '找不到这个回忆册任务接口。' })
  }
  const methods = review ? ['POST'] : !id ? ['GET', 'POST'] : !action ? ['GET'] : action === 'messages' ? ['PUT'] : ['POST']
  if (!methods.includes(req.method)) {
    res.setHeader('allow', methods.join(', '))
    return reply(res, 405, { error: '此接口不支持此请求方法。' })
  }

  try {
    startJournalJobs()
    if (!id && req.method === 'GET') return reply(res, 200, listJobs(new URLSearchParams(query).get('contactId')))
    if (!id) {
      const input = await readRequest(req, false, true)
      if (input?.review !== undefined && typeof input.review !== 'boolean') throw failure(400, '请选择有效的选材方式。')
      const { created, job } = await createJob(input, review || input?.review === true)
      return reply(res, created ? 201 : 200, job)
    }
    if (!action) return reply(res, 200, snapshot(readJob(id)))
    if (action === 'messages') return reply(res, 200, upload(id, await readRequest(req, true)))
    if (action === 'cancel') return reply(res, 200, cancel(id))

    const job = action === 'confirm' ? confirmSelection(id, await readRequest(req, false, true)) :
      action === 'retry' ? retry(id) : enqueue(id, (await readRequest(req))?.expectedMessages)
    wake()
    return reply(res, 202, job)
  } catch (error) {
    const status = Number.isInteger(error?.status) ? error.status : 500
    return reply(res, status, { error: error?.status ? error.message : '无法读取或保存本地回忆册任务。' })
  }
}
