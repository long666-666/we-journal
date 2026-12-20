import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import {
  generateStoryVisualImage, prepareStoryVisualPrompt, recognizeStoryVisualLayout, requireStoryVisualSettings,
} from './imageModel.mjs'
import { failure, isLocalRequest, jsonBody, reply } from './modelConnection.mjs'

const endpoint = '/api/journal/visual-jobs'
const databasePath = process.env.WEJOURNEY_STORY_VISUAL_JOBS_DB
  ? resolve(process.env.WEJOURNEY_STORY_VISUAL_JOBS_DB)
  : fileURLToPath(new URL('../.wejourney/story-visual-jobs.sqlite', import.meta.url))
const maxChapters = 120
const leaseDuration = 20_000
const leasePollInterval = 3_000

let database
let active
let timer
let wakeScheduled = false

function store() {
  if (database) return database
  mkdirSync(dirname(databasePath), { recursive: true, mode: 0o700 })
  const db = new DatabaseSync(databasePath)
  try {
    db.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS story_visual_jobs (
        id TEXT PRIMARY KEY,
        contact_id TEXT NOT NULL,
        book_title TEXT,
        direction TEXT NOT NULL,
        fingerprint TEXT NOT NULL UNIQUE,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        run_token TEXT,
        lease_until INTEGER
      );
      CREATE INDEX IF NOT EXISTS story_visual_jobs_contact ON story_visual_jobs (contact_id, updated_at);
      CREATE INDEX IF NOT EXISTS story_visual_jobs_queue ON story_visual_jobs (status, created_at);
      CREATE TABLE IF NOT EXISTS story_visual_chapters (
        job_id TEXT NOT NULL REFERENCES story_visual_jobs (id) ON DELETE CASCADE,
        id TEXT NOT NULL,
        position INTEGER NOT NULL,
        title TEXT NOT NULL,
        input TEXT,
        status TEXT NOT NULL,
        step TEXT,
        prompt TEXT,
        summary TEXT,
        image_mime TEXT,
        image BLOB,
        layout TEXT,
        error TEXT,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (job_id, id)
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

const now = () => new Date().toISOString()

function readJob(id) {
  const row = store().prepare('SELECT * FROM story_visual_jobs WHERE id = ?').get(id)
  if (!row) throw failure(404, '找不到这个图文版式任务。')
  return row
}

function snapshot(row, includePrompt = false) {
  const chapters = store().prepare(`
    SELECT id, title, status, step, summary, error, updated_at,
      prompt IS NOT NULL AS has_prompt, image_mime IS NOT NULL AS has_image
      ${includePrompt ? ', prompt' : ''}
    FROM story_visual_chapters WHERE job_id = ? ORDER BY position
  `).all(row.id)

  const sections = chapters.map(chapter => ({
    id: chapter.id, title: chapter.title, status: chapter.status,
    step: chapter.step ?? undefined, summary: chapter.summary ?? undefined,
    error: chapter.error ?? undefined, prompt: chapter.prompt ?? undefined, updatedAt: chapter.updated_at,
    hasPrompt: Boolean(chapter.has_prompt), hasImage: Boolean(chapter.has_image),
  }))

  return {
    id: row.id, contactId: row.contact_id, bookTitle: row.book_title ?? undefined, status: row.status,
    createdAt: row.created_at, updatedAt: row.updated_at, total: sections.length,
    completed: sections.filter(section => section.status === 'completed').length,
    skipped: sections.filter(section => section.status === 'skipped').length,
    failed: sections.filter(section => section.status === 'failed').length,
    sections,
  }
}

function listJobs(contactId) {
  if (contactId !== null && !requiredId(contactId)) throw failure(400, '联系人编号无效。')
  const db = store()
  const activeFirst = "ORDER BY CASE WHEN status IN ('queued', 'running') THEN 0 ELSE 1 END, updated_at DESC, id"
  const rows = contactId === null
    ? db.prepare(`SELECT * FROM story_visual_jobs ${activeFirst} LIMIT 30`).all()
    : db.prepare(`SELECT * FROM story_visual_jobs WHERE contact_id = ? ${activeFirst} LIMIT 30`).all(contactId)
  return { jobs: rows.map(row => snapshot(row)) }
}

function requiredId(value) {
  return typeof value === 'string' && value.trim() === value && value.length > 0 &&
    value.length <= 512 && !/[\u0000-\u001f\u007f]/.test(value)
}

function cleanText(value, limit) {
  return typeof value === 'string' ? value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ').trim().slice(0, limit) : ''
}

function readInput(value) {
  const contactId = value?.contactId
  if (!requiredId(contactId) || !Array.isArray(value.sections) || value.sections.length === 0 ||
      value.sections.length > maxChapters) {
    throw failure(400, `请为联系人提交 1 至 ${maxChapters} 个章节生成图文版式。`)
  }
  const direction = cleanText(value.direction, 240)
  const characterContext = cleanText(value.characterContext, 1000)
  const bookTitle = cleanText(value.bookTitle, 150) || null
  const ids = new Set()
  const sections = value.sections.map(section => {
    const id = section?.id
    const title = cleanText(section?.title, 160)
    const paragraphs = Array.isArray(section?.entries)
      ? section.entries.map(entry => cleanText(entry?.text, 900)).filter(Boolean).slice(0, 6) : []
    if (!requiredId(id) || ids.has(id) || !title || !paragraphs.length) {
      throw failure(400, '每个章节都需要不同的编号、标题和正文。')
    }
    ids.add(id)
    return { id, title, paragraphs, accentText: cleanText(section.accentText, 180) }
  })
  return { contactId, direction, characterContext, bookTitle, sections, force: value.force === true }
}

async function createJob(value) {
  const input = readInput(value)
  const { contactId, direction, characterContext, bookTitle, sections, force } = input
  // A completed object-only task (including a previous skip) cannot satisfy
  // a new scene request. Retrying the same scene and context is idempotent.
  const fingerprint = createHash('sha256').update(JSON.stringify({ kind: 'scene-v1', force, contactId, direction, characterContext,
    sections: [...sections].sort((a, b) => a.id < b.id ? -1 : 1),
  })).digest('hex')
  const existing = () => store().prepare('SELECT * FROM story_visual_jobs WHERE fingerprint = ?').get(fingerprint)
  const alreadyCreated = existing()
  if (alreadyCreated) return { created: false, job: snapshot(alreadyCreated, true) }
  await requireStoryVisualSettings()

  return transaction(db => {
    const duplicate = existing()
    if (duplicate) return { created: false, job: snapshot(duplicate, true) }
    const id = randomUUID()
    const stamped = now()
    db.prepare(`
      INSERT INTO story_visual_jobs (id, contact_id, book_title, direction, fingerprint, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 'queued', ?, ?)
    `).run(id, contactId, bookTitle, direction, fingerprint, stamped, stamped)
    const insert = db.prepare(`
      INSERT INTO story_visual_chapters (job_id, id, position, title, input, status, updated_at)
      VALUES (?, ?, ?, ?, ?, 'queued', ?)
    `)
    for (const [position, { id: sectionId, title, paragraphs, accentText }] of sections.entries()) {
      insert.run(id, sectionId, position, title, JSON.stringify({
        kind: 'object', scene: true, force, title, paragraphs, accentText, designDirection: direction, characterContext,
      }), stamped)
    }
    return { created: true, job: snapshot(readJob(id), true) }
  })
}

function retry(id) {
  return transaction(db => {
    const job = readJob(id)
    if (['queued', 'running', 'completed'].includes(job.status)) return snapshot(job, true)
    const stamped = now()
    db.prepare(`
      UPDATE story_visual_chapters SET status = 'queued', error = NULL, updated_at = ?
      WHERE job_id = ? AND status NOT IN ('completed', 'skipped')
    `).run(stamped, id)
    db.prepare(`
      UPDATE story_visual_jobs SET status = 'queued', updated_at = ?, lease_until = NULL, run_token = NULL WHERE id = ?
    `).run(stamped, id)
    return snapshot(readJob(id), true)
  })
}

function cancel(id) {
  const result = transaction(db => {
    const job = readJob(id)
    if (!['queued', 'running'].includes(job.status)) return snapshot(job, true)
    const stamped = now()
    db.prepare(`
      UPDATE story_visual_chapters SET status = 'cancelled', updated_at = ?
      WHERE job_id = ? AND status IN ('queued', 'running')
    `).run(stamped, id)
    db.prepare(`
      UPDATE story_visual_jobs SET status = 'cancelled', updated_at = ?, lease_until = NULL, run_token = NULL WHERE id = ?
    `).run(stamped, id)
    return snapshot(readJob(id), true)
  })
  if (result.status === 'cancelled' && active?.id === id) active.controller.abort()
  return result
}

function toDataUrl(mime, bytes) {
  return `data:${mime};base64,${Buffer.from(bytes).toString('base64')}`
}

function chapterResult(jobId, sectionId) {
  readJob(jobId)
  const row = store().prepare(`
    SELECT image_mime, image, layout FROM story_visual_chapters WHERE job_id = ? AND id = ? AND status = 'completed'
  `).get(jobId, sectionId)
  if (!row) throw failure(404, '此章节暂时没有可应用的图文版式。')
  const image = toDataUrl(row.image_mime, row.image)
  const layout = JSON.parse(row.layout)
  return layout?.kind === 'object' ? {
    image, kind: 'object', objectPlacement: layout.objectPlacement, ...(layout.scene === true && { scene: true }),
  } : { image, layout }
}

function claim() {
  const db = store()
  const time = Date.now()
  const leased = db.prepare("SELECT 1 FROM story_visual_jobs WHERE status = 'running' AND lease_until > ? LIMIT 1")
  if (leased.get(time) || !db.prepare("SELECT 1 FROM story_visual_jobs WHERE status IN ('queued', 'running') LIMIT 1").get()) return null
  return transaction(() => {
    if (leased.get(time)) return null
    const candidate = db.prepare(`
      SELECT id FROM story_visual_jobs
      WHERE status IN ('running', 'queued') ORDER BY created_at, id LIMIT 1
    `).get()
    if (!candidate) return null
    db.prepare(`
      UPDATE story_visual_jobs SET status = 'running', run_token = ?, lease_until = ?, updated_at = ? WHERE id = ?
    `).run(randomUUID(), time + leaseDuration, now(), candidate.id)
    return readJob(candidate.id)
  })
}

function updateChapter(run, sectionId, assignments, values) {
  const { id, token, controller } = run
  controller.signal.throwIfAborted()
  const db = store()
  const stamped = now()
  const changed = db.prepare(`
    UPDATE story_visual_chapters SET ${assignments}, updated_at = ?
    WHERE job_id = ? AND id = ? AND EXISTS (
      SELECT 1 FROM story_visual_jobs WHERE id = ? AND status = 'running' AND run_token = ?
    )
  `).run(...values, stamped, id, sectionId, id, token)
  if (changed.changes !== 1) controller.abort()
  controller.signal.throwIfAborted()
  db.prepare('UPDATE story_visual_jobs SET updated_at = ? WHERE id = ? AND run_token = ?').run(stamped, id, token)
}

async function processChapter(run, sectionId) {
  const { controller, id } = run
  const { signal } = controller
  const chapter = store().prepare(`
    SELECT input, prompt, image_mime, image, layout FROM story_visual_chapters WHERE job_id = ? AND id = ?
  `).get(id, sectionId)
  const start = step => updateChapter(run, sectionId, "status = 'running', step = ?", [step])
  try {
    const input = JSON.parse(chapter.input)
    const legacy = input.kind !== 'object'
    let prompt = chapter.prompt
    if (!prompt) {
      start('prompt')
      const planned = await prepareStoryVisualPrompt(input, signal, { legacy })
      if (planned.decision === 'skip') {
        updateChapter(run, sectionId, "status = 'skipped', summary = ?, input = NULL, error = NULL", [planned.summary])
        return
      }
      prompt = planned.prompt
      const placement = legacy ? null : JSON.stringify({
        kind: 'object', objectPlacement: planned.objectPlacement, ...(input.scene === true && { scene: true }),
      })
      // Once we have the prompt, subsequent retries need only the rendering
      // mode. Discard chat excerpts and character notes even if rendering fails.
      const mode = legacy ? {} : { kind: 'object', scene: input.scene === true }
      updateChapter(run, sectionId, 'prompt = ?, summary = ?, layout = ?, input = ?', [
        prompt, planned.summary, placement, JSON.stringify(mode),
      ])
    }

    let image = chapter.image_mime && toDataUrl(chapter.image_mime, chapter.image)
    if (!image) {
      start('image')
      image = await generateStoryVisualImage(prompt, signal, { legacy })
      const format = /^data:(image\/(?:png|jpeg|webp));base64,/.exec(image)
      if (!format) throw failure(502, '生图服务没有返回有效的参考图。')
      updateChapter(run, sectionId, 'image_mime = ?, image = ?', [
        format[1], Buffer.from(image.slice(format[0].length), 'base64'),
      ])
    }

    if (legacy) {
      start('layout')
      const layout = await recognizeStoryVisualLayout(image, signal)
      updateChapter(run, sectionId, "status = 'completed', layout = ?, input = NULL, error = NULL", [JSON.stringify(layout)])
    } else {
      updateChapter(run, sectionId, "status = 'completed', input = NULL, error = NULL", [])
    }
  } catch (error) {
    signal.throwIfAborted()
    const detail = Number.isInteger(error?.status) && typeof error.message === 'string'
      ? error.message.slice(0, 300) : '本章版式生成中断，请稍后重试。'
    updateChapter(run, sectionId, "status = 'failed', error = ?", [detail])
  }
}

async function execute(run) {
  const { id, token, controller: { signal } } = run
  const db = store()
  const chapters = db.prepare(`
    SELECT id FROM story_visual_chapters WHERE job_id = ? AND status IN ('queued', 'running') ORDER BY position
  `).all(id)
  for (const chapter of chapters) {
    signal.throwIfAborted()
    await processChapter(run, chapter.id)
  }
  signal.throwIfAborted()
  const totals = db.prepare(`
    SELECT SUM(status IN ('completed', 'skipped')) AS processed, SUM(status = 'failed') AS failed
    FROM story_visual_chapters WHERE job_id = ?
  `).get(id)
  const status = !totals.failed ? 'completed' : totals.processed ? 'partial' : 'failed'
  db.prepare(`
    UPDATE story_visual_jobs SET status = ?, run_token = NULL, lease_until = NULL, updated_at = ?
    WHERE id = ? AND status = 'running' AND run_token = ?
  `).run(status, now(), id, token)
}

function tick() {
  if (active) {
    const { id, token, controller } = active
    if (!controller.signal.aborted) {
      const renewed = store().prepare(`
        UPDATE story_visual_jobs SET lease_until = ? WHERE id = ? AND status = 'running' AND run_token = ?
      `).run(Date.now() + leaseDuration, id, token)
      if (renewed.changes !== 1) controller.abort()
    }
    return
  }

  const row = claim()
  if (!row) return
  const run = { id: row.id, token: row.run_token, controller: new AbortController() }
  active = run
  void execute(run).catch(() => {
    if (!run.controller.signal.aborted) console.error('[图文版式] 无法保存任务当前进度。')
  }).finally(() => {
    active = undefined
    wake()
  })
}

function safeTick() {
  try {
    tick()
  } catch {
    console.error('[图文版式] 无法访问本地任务数据库。')
  }
}

function wake() {
  if (wakeScheduled) return
  wakeScheduled = true
  setImmediate(() => {
    wakeScheduled = false
    safeTick()
  })
}

export function startStoryVisualJobs() {
  if (timer) return
  timer = setInterval(safeTick, leasePollInterval)
  timer.unref()
  wake()
}

function readRequest(req) {
  return jsonBody(req, 3 * 1024 * 1024, {
    contentType: '请发送 JSON 格式的章节数据。',
    limit: '章节数据过大，请减少本批章节数量。',
    json: '章节数据的 JSON 格式无效。',
  })
}

export async function storyVisualJobsMiddleware(req, res, next) {
  const [pathname, query] = (req.url ?? '/').split('?', 2)
  if (pathname !== endpoint && !pathname.startsWith(endpoint + '/')) return next()
  if (!isLocalRequest(req)) return reply(res, 403, { error: '请在本机打开应用后管理图文版式任务。' })
  const path = pathname.slice(endpoint.length + 1)
  const [id, action, section, ...extra] = path.split('/')
  if ((path && !/^[0-9a-f-]{36}$/.test(id)) || extra.length ||
      (action !== undefined && !['retry', 'cancel', 'chapters'].includes(action)) ||
      (action === 'chapters' ? !section : section !== undefined)) {
    return reply(res, 404, { error: '找不到这个图文版式接口。' })
  }
  const methods = !id ? ['GET', 'POST'] : !action || action === 'chapters' ? ['GET'] : ['POST']
  if (!methods.includes(req.method)) {
    res.setHeader('allow', methods.join(', '))
    return reply(res, 405, { error: '此接口不支持此请求方式。' })
  }

  try {
    startStoryVisualJobs()
    if (!id && req.method === 'GET') return reply(res, 200, listJobs(new URLSearchParams(query).get('contactId')))
    if (!id) {
      const { created, job } = await createJob(await readRequest(req))
      wake()
      return reply(res, created ? 201 : 200, job)
    }
    if (!action) return reply(res, 200, snapshot(readJob(id), true))
    if (action === 'chapters') {
      let sectionId
      try { sectionId = decodeURIComponent(section) } catch { throw failure(400, '章节编号无效。') }
      if (!requiredId(sectionId)) throw failure(400, '章节编号无效。')
      return reply(res, 200, chapterResult(id, sectionId))
    }
    const job = action === 'cancel' ? cancel(id) : retry(id)
    wake()
    return reply(res, action === 'cancel' ? 200 : 202, job)
  } catch (error) {
    const status = Number.isInteger(error?.status) ? error.status : 500
    return reply(res, status, { error: error?.status ? error.message : '无法读取或保存本地图文版式任务。' })
  }
}
