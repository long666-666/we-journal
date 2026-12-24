import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import {
  generateStoryVisualImage, prepareStoryVisualPrompt, recognizeStoryVisualLayout, requireStoryVisualSettings,
} from './imageModel.mjs'
import { failure, isLocalRequest, jsonBody, reply } from './modelConnection.mjs'
import { readGenerationLimits } from './generationSettings.mjs'
import { ensureVisualLinks } from './visualRecovery.mjs'

const endpoint = '/api/journal/visual-jobs'
const databasePath = process.env.WEJOURNEY_STORY_VISUAL_JOBS_DB
  ? resolve(process.env.WEJOURNEY_STORY_VISUAL_JOBS_DB)
  : fileURLToPath(new URL('../.wejourney/story-visual-jobs.sqlite', import.meta.url))
const maxChapters = 120
const portraitReferenceLimit = 290_000
const referencedId = id => id.startsWith('ref-')
const queuedStatus = id => referencedId(id) ? 'queued_reference' : 'queued'
const runningStatus = id => referencedId(id) ? 'running_reference' : 'running'
const queueStatuses = "'queued', 'running', 'queued_reference', 'running_reference'"
const runningStatuses = "'running', 'running_reference'"
const leaseDuration = 20_000
const leasePollInterval = 3_000

let database
let active
let timer
let wakeScheduled = false

// Send invalidations only. Clients fetch snapshots separately and still poll
// when another process owns the SQLite lease, or an event stream is unavailable.
const listeners = new Map()
const changedContacts = new Set()
let changeScheduled = false

function sendEvent(res, body) {
  if (res.destroyed || res.writableEnded) return
  try {
    // A slow or closed browser must never interfere with a completed chapter.
    if (!res.writableNeedDrain) res.write(body)
  } catch {
    res.destroy()
  }
}

function listen(res, contactId) {
  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache, no-store, no-transform',
    'x-accel-buffering': 'no',
  })
  listeners.set(res, contactId)
  const ping = setInterval(() => sendEvent(res, ': heartbeat\n\n'), 20_000)
  ping.unref()
  function disconnect() {
    listeners.delete(res)
    clearInterval(ping)
  }
  res.once('close', disconnect)
  res.once('error', disconnect)
  sendEvent(res, 'retry: 3000\n\n')
}

function notifyChange(contactId) {
  if (!listeners.size) return
  changedContacts.add(contactId)
  if (changeScheduled) return
  changeScheduled = true
  setImmediate(() => {
    changeScheduled = false
    for (const [res, filter] of listeners) {
      if (filter === null || changedContacts.has(filter)) sendEvent(res, 'data: updated\n\n')
    }
    changedContacts.clear()
  })
}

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
      CREATE TABLE IF NOT EXISTS story_visual_portraits (
        job_id TEXT PRIMARY KEY REFERENCES story_visual_jobs(id) ON DELETE CASCADE,
        section_ids TEXT NOT NULL,
        mime TEXT NOT NULL,
        image BLOB NOT NULL
      );
    `)
    ensureVisualLinks(db)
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
  const aliases = new Map()
  for (const link of store().prepare(`SELECT source_section_id, target_section_id
    FROM story_visual_links WHERE source_job_id = ?`).all(row.id)) {
    const list = aliases.get(link.source_section_id) ?? []
    list.push(link.target_section_id)
    aliases.set(link.source_section_id, list)
  }
  const recoveredFrom = row.status === 'cancelled'
    ? store().prepare('SELECT source_job_id FROM story_visual_links WHERE target_job_id = ? LIMIT 1').get(row.id)?.source_job_id
    : undefined
  const chapters = store().prepare(`
    SELECT id, title, status, step, summary, error, updated_at,
      prompt IS NOT NULL AS has_prompt, image_mime IS NOT NULL AS has_image
      ${includePrompt ? ', prompt' : ''}
    FROM story_visual_chapters WHERE job_id = ? ORDER BY position
  `).all(row.id)

  const sections = chapters.map(chapter => ({
    id: chapter.id, title: chapter.title, status: chapter.status,
    aliases: aliases.get(chapter.id),
    step: chapter.step ?? undefined, summary: chapter.summary ?? undefined,
    error: chapter.error ?? undefined, prompt: chapter.prompt ?? undefined, updatedAt: chapter.updated_at,
    hasPrompt: Boolean(chapter.has_prompt), hasImage: Boolean(chapter.has_image),
  }))

  return {
    id: row.id, contactId: row.contact_id, bookTitle: row.book_title ?? undefined, recoveredFrom,
    status: row.status.replace(/_reference$/, ''),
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
  const activeFirst = `ORDER BY CASE WHEN status IN (${queueStatuses}) THEN 0 ELSE 1 END, updated_at DESC, id`
  const rows = contactId === null
    ? db.prepare(`SELECT * FROM story_visual_jobs ${activeFirst} LIMIT 30`).all()
    // Readers also need completed chapters from older batches to restore
    // pictures that finished while the book was closed.
    : db.prepare(`SELECT * FROM story_visual_jobs WHERE contact_id = ? ${activeFirst}`).all(contactId)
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
    return { id, title, paragraphs, accentText: cleanText(section.accentText, 180),
      ...(typeof section.characterContext === 'string' && { characterContext: cleanText(section.characterContext, 1000) }) }
  })
  return { contactId, direction, characterContext, bookTitle, sections, force: value.force === true }
}

function readPortraitReference(value, sections) {
  const { portraitReference, referenceSectionIds: requested } = value
  if (typeof portraitReference !== 'string' || portraitReference.length > portraitReferenceLimit) {
    throw failure(400, '人物参考图无效或过大，请重新准备漫画人物。')
  }
  const raster = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(portraitReference)
  if (!raster) throw failure(400, '人物参考图须为 PNG、JPEG 或 WebP。')
  const [, mime, encoded] = raster
  const bytes = Buffer.from(encoded, 'base64')
  const matchesMime = {
    'image/png': bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
    'image/jpeg': bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff,
    'image/webp': bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP',
  }
  if (bytes.toString('base64') !== encoded || !matchesMime[mime]) {
    throw failure(400, '无法读取人物参考图，请重新准备漫画人物。')
  }
  const allowedIds = new Set(sections.map(section => section.id))
  if (!Array.isArray(requested) || !requested.length || requested.length > sections.length ||
    new Set(requested).size !== requested.length || requested.some(id => !allowedIds.has(id))) {
    throw failure(400, '引用漫画人物的章节编号无效。')
  }
  return { mime, bytes, sectionIds: [...requested].sort() }
}

async function createJob(value, withPortrait) {
  const input = readInput(value)
  const { contactId, direction, characterContext, bookTitle, sections, force } = input
  if (!withPortrait && (value.portraitReference !== undefined || value.referenceSectionIds !== undefined)) {
    throw failure(400, '包含人物参考图的配图须使用专用入口。')
  }
  const portrait = withPortrait ? readPortraitReference(value, sections) : undefined
  // A completed object-only task (including a previous skip) cannot satisfy
  // a new scene request. Retrying the same scene and context is idempotent.
  const fingerprint = createHash('sha256').update(JSON.stringify({ kind: 'scene-v2', force, contactId, direction, characterContext,
    sections: [...sections].sort((a, b) => a.id < b.id ? -1 : 1),
    ...(portrait && { portrait: {
      mime: portrait.mime, digest: createHash('sha256').update(portrait.bytes).digest('hex'), sectionIds: portrait.sectionIds,
    } }),
  })).digest('hex')
  const existing = () => store().prepare('SELECT * FROM story_visual_jobs WHERE fingerprint = ?').get(fingerprint)
  const alreadyCreated = existing()
  const canRestoreSkipped = row => force && ['completed', 'partial', 'failed'].includes(row.status) &&
    store().prepare("SELECT 1 FROM story_visual_chapters WHERE job_id = ? AND status = 'skipped' LIMIT 1").get(row.id)
  if (alreadyCreated && !canRestoreSkipped(alreadyCreated)) return { created: false, job: snapshot(alreadyCreated, true) }
  await requireStoryVisualSettings()

  function chapterInput({ title, paragraphs, accentText, characterContext: sceneContext }) {
    return JSON.stringify({
      kind: 'object', scene: true, force: true, title, paragraphs, accentText, designDirection: direction,
      characterContext: sceneContext ?? characterContext,
    })
  }

  return transaction(db => {
    const duplicate = existing()
    if (duplicate && !canRestoreSkipped(duplicate)) return { created: false, job: snapshot(duplicate, true) }
    // Legacy workers only claim unqualified states and only accept plain UUIDs.
    const id = duplicate?.id ?? ((portrait ? 'ref-' : '') + randomUUID())
    const stamped = now()
    if (duplicate) {
      // Older workers discarded the input on skip. A user-requested refill
      // with the exact same fingerprint supplies it again, without re-billing
      // any finished chapter or submitting an uncertain failed request.
      const restore = db.prepare(`
        UPDATE story_visual_chapters SET input = ?, status = 'queued', step = NULL,
          summary = NULL, error = NULL, updated_at = ?
        WHERE job_id = ? AND id = ? AND status = 'skipped'
      `)
      for (const section of sections) restore.run(chapterInput(section), stamped, id, section.id)
      db.prepare('UPDATE story_visual_jobs SET status = ?, updated_at = ? WHERE id = ?')
        .run(queuedStatus(id), stamped, id)
    } else {
      db.prepare(`
        INSERT INTO story_visual_jobs (id, contact_id, book_title, direction, fingerprint, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(id, contactId, bookTitle, direction, fingerprint, queuedStatus(id), stamped, stamped)
    }
    if (portrait) {
      db.prepare('INSERT OR IGNORE INTO story_visual_portraits (job_id, section_ids, mime, image) VALUES (?, ?, ?, ?)')
        .run(id, JSON.stringify(portrait.sectionIds), portrait.mime, portrait.bytes)
    }
    if (duplicate) return { created: false, job: snapshot(readJob(id), true) }
    const insert = db.prepare(`
      INSERT INTO story_visual_chapters (job_id, id, position, title, input, status, updated_at)
      VALUES (?, ?, ?, ?, ?, 'queued', ?)
    `)
    for (const [position, section] of sections.entries()) {
      insert.run(id, section.id, position, section.title, chapterInput(section), stamped)
    }
    return { created: true, job: snapshot(readJob(id), true) }
  })
}

function retry(id) {
  return transaction(db => {
    const job = readJob(id)
    const recovered = db.prepare('SELECT source_job_id FROM story_visual_links WHERE target_job_id = ? LIMIT 1').get(id)
    if (recovered) return snapshot(readJob(recovered.source_job_id), true)
    if ([queuedStatus(id), runningStatus(id), 'completed'].includes(job.status)) return snapshot(job, true)
    const stamped = now()
    db.prepare(`
      UPDATE story_visual_chapters SET status = 'queued', error = NULL, updated_at = ?
      WHERE job_id = ? AND status NOT IN ('completed', 'skipped')
    `).run(stamped, id)
    db.prepare(`
      UPDATE story_visual_jobs SET status = ?, updated_at = ?, lease_until = NULL, run_token = NULL WHERE id = ?
    `).run(queuedStatus(id), stamped, id)
    return snapshot(readJob(id), true)
  })
}

function cancel(id) {
  const result = transaction(db => {
    const job = readJob(id)
    if (![queuedStatus(id), runningStatus(id)].includes(job.status)) return snapshot(job, true)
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
  const leased = db.prepare(`SELECT 1 FROM story_visual_jobs WHERE status IN (${runningStatuses}) AND lease_until > ? LIMIT 1`)
  if (leased.get(time) || !db.prepare(`SELECT 1 FROM story_visual_jobs WHERE status IN (${queueStatuses}) LIMIT 1`).get()) return null
  return transaction(() => {
    if (leased.get(time)) return null
    const candidate = db.prepare(`
      SELECT id, status FROM story_visual_jobs
      WHERE status IN (${queueStatuses}) ORDER BY created_at, id LIMIT 1
    `).get()
    if (!candidate) return null
    // An expired worker may have dispatched a billable image request but
    // crashed before receiving its result. Do not dispatch it again on boot.
    if (candidate.status === runningStatus(candidate.id)) {
      db.prepare(`
        UPDATE story_visual_chapters SET status = 'failed', error = ?, updated_at = ?
        WHERE job_id = ? AND status = 'running' AND step = 'image' AND image_mime IS NULL
      `).run('上次生图连接中断，服务商可能已计费。请核对后手动重试。', now(), candidate.id)
    }
    db.prepare(`
      UPDATE story_visual_jobs SET status = ?, run_token = ?, lease_until = ?, updated_at = ? WHERE id = ?
    `).run(runningStatus(candidate.id), randomUUID(), time + leaseDuration, now(), candidate.id)
    return readJob(candidate.id)
  })
}

function updateChapter(run, sectionId, assignments, values) {
  const { id, token, controller } = run
  controller.signal.throwIfAborted()
  const stamped = now()
  const changed = transaction(db => {
    const lease = db.prepare(`
      UPDATE story_visual_jobs SET updated_at = ? WHERE id = ? AND status = ? AND run_token = ?
    `).run(stamped, id, runningStatus(id), token)
    if (lease.changes !== 1) return false
    const chapter = db.prepare(`
      UPDATE story_visual_chapters SET ${assignments}, updated_at = ? WHERE job_id = ? AND id = ?
    `).run(...values, stamped, id, sectionId)
    return chapter.changes === 1
  })
  if (!changed) controller.abort()
  controller.signal.throwIfAborted()
  notifyChange(run.contactId)
}

async function processChapter(run, sectionId, portrait) {
  const { controller, id } = run
  const { signal } = controller
  const chapter = store().prepare(`
    SELECT input, prompt, image_mime, image, layout FROM story_visual_chapters WHERE job_id = ? AND id = ?
  `).get(id, sectionId)
  const start = step => updateChapter(run, sectionId, "status = 'running', step = ?", [step])
  try {
    if (referencedId(id) && !portrait) throw failure(409, '找不到这批任务的人物参考图，请重新发起配图。')
    const input = JSON.parse(chapter.input)
    const legacy = input.kind !== 'object'
    let prompt = chapter.prompt
    if (!prompt) {
      start('prompt')
      const planned = await prepareStoryVisualPrompt(legacy ? input : { ...input, force: true }, signal, { legacy })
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
      const usePortrait = portrait?.sections.has(sectionId)
      const referenceNote = '唯一参考图画的是好友，和叙述者是不同的人；只在好友实际出镜时采用参考图的相貌。'
      const line = prompt.indexOf('\n')
      const renderPrompt = !usePortrait ? prompt : line < 0 ? referenceNote + '\n' + prompt :
        prompt.slice(0, line + 1) + referenceNote + '\n' + prompt.slice(line + 1)
      image = await generateStoryVisualImage(renderPrompt, signal, { legacy, references: usePortrait ? [portrait.image] : undefined })
      const format = /^data:(image\/(?:png|jpeg|webp));base64,/.exec(image)
      if (!format) throw failure(502, '生图服务没有返回有效的参考图。')
      const values = [format[1], Buffer.from(image.slice(format[0].length), 'base64')]
      if (!legacy) {
        updateChapter(run, sectionId, "image_mime = ?, image = ?, status = 'completed', input = NULL, error = NULL", values)
        return
      }
      updateChapter(run, sectionId, 'image_mime = ?, image = ?', values)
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
  const { id, controller: { signal } } = run
  const db = store()
  const savedPortrait = referencedId(id) ? db.prepare('SELECT section_ids, mime, image FROM story_visual_portraits WHERE job_id = ?').get(id) : null
  const portrait = savedPortrait ? {
    sections: new Set(JSON.parse(savedPortrait.section_ids)), image: toDataUrl(savedPortrait.mime, savedPortrait.image),
  } : null
  const chapters = db.prepare(`
    SELECT id FROM story_visual_chapters WHERE job_id = ? AND status IN ('queued', 'running') ORDER BY position
  `).all(id)
  // The lease belongs to this book. Only this scheduler advances its cursor.
  // Finish the other chapters even when a single upstream request fails.
  let cursor = 0
  const pending = new Set()
  let failure
  try {
    while (cursor < chapters.length || pending.size) {
      signal.throwIfAborted()
      const { imageConcurrency } = await readGenerationLimits()
      signal.throwIfAborted()
      while (pending.size < imageConcurrency && cursor < chapters.length) {
        const work = processChapter(run, chapters[cursor++].id, portrait).catch(error => {
          // Only cancellation, loss of the lease or local storage errors escape processChapter.
          failure ??= error
          run.controller.abort()
        }).finally(() => pending.delete(work))
        pending.add(work)
      }
      if (pending.size) {
        let refresh
        try {
          await Promise.race([...pending, new Promise(resolve => { refresh = setTimeout(resolve, leasePollInterval) })])
        } finally { clearTimeout(refresh) }
      }
      if (failure) throw failure
    }
  } finally {
    if (pending.size) {
      run.controller.abort()
      await Promise.allSettled(pending)
    }
  }
  signal.throwIfAborted()
  finishJob(run)
}

function finishJob({ id, token }, interruption) {
  transaction(db => {
    // A cancelled run or one whose lease was taken over must not alter its successor.
    if (!db.prepare('SELECT 1 FROM story_visual_jobs WHERE id = ? AND status = ? AND run_token = ?')
      .get(id, runningStatus(id), token)) return
    if (interruption) {
      const message = Number.isInteger(interruption.status) && typeof interruption.message === 'string'
        ? interruption.message.slice(0, 300) : '本机配图任务中断，请检查可用存储空间后重试。'
      db.prepare(`
        UPDATE story_visual_chapters SET status = 'failed', updated_at = ?,
          error = CASE WHEN status = 'running' AND step = 'image' AND image_mime IS NULL
            THEN '上次生图连接中断，服务商可能已计费。请核对后手动重试。' ELSE ? END
        WHERE job_id = ? AND status IN ('queued', 'running')
      `).run(now(), message, id)
    }
    const totals = db.prepare(`
      SELECT SUM(status IN ('completed', 'skipped')) AS processed, SUM(status = 'failed') AS failed
      FROM story_visual_chapters WHERE job_id = ?
    `).get(id)
    const status = !totals.failed ? 'completed' : totals.processed ? 'partial' : 'failed'
    const updated = db.prepare(`
      UPDATE story_visual_jobs SET status = ?, run_token = NULL, lease_until = NULL, updated_at = ?
      WHERE id = ? AND status = ? AND run_token = ?
    `).run(status, now(), id, runningStatus(id), token)
    // Keep the image only while unfinished chapters can still be retried.
    if (updated.changes === 1 && status === 'completed' && referencedId(id)) {
      db.prepare('DELETE FROM story_visual_portraits WHERE job_id = ?').run(id)
    }
  })
}

function tick() {
  if (active) {
    const { id, token, controller } = active
    if (!controller.signal.aborted) {
      const renewed = store().prepare(`
        UPDATE story_visual_jobs SET lease_until = ? WHERE id = ? AND status = ? AND run_token = ?
      `).run(Date.now() + leaseDuration, id, runningStatus(id), token)
      if (renewed.changes !== 1) controller.abort()
    }
    return
  }

  const row = claim()
  if (!row) return
  const run = { id: row.id, contactId: row.contact_id, token: row.run_token, controller: new AbortController() }
  active = run
  notifyChange(run.contactId)
  void execute(run).catch(error => {
    // Missing settings and workflow errors should appear in the log, not
    // sit in "running" and restart the entire batch whenever the lease expires.
    try { finishJob(run, error) }
    catch { console.error('[图文版式] 无法保存任务当前进度。') }
  }).finally(() => {
    notifyChange(run.contactId)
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
  if (path === 'events') {
    if (req.method !== 'GET') return reply(res, 405, { error: '此接口仅支持 GET。' })
    const contactId = new URLSearchParams(query).get('contactId')
    if (contactId !== null && !requiredId(contactId)) return reply(res, 400, { error: '联系人编号无效。' })
    return listen(res, contactId)
  }
  // The old endpoint would ignore unknown request fields, so never submit a
  // portrait job through it. Older servers return 404 on the explicit path.
  const withPortrait = path === 'with-portrait'
  const [id, action, section, ...extra] = withPortrait ? [''] : path.split('/')
  if ((!withPortrait && path && !/^(?:ref-)?[0-9a-f-]{36}$/.test(id)) || extra.length ||
      (action !== undefined && !['retry', 'cancel', 'chapters'].includes(action)) ||
      (action === 'chapters' ? !section : section !== undefined)) {
    return reply(res, 404, { error: '找不到这个图文版式接口。' })
  }
  const methods = withPortrait ? ['POST'] : !id ? ['GET', 'POST'] : !action || action === 'chapters' ? ['GET'] : ['POST']
  if (!methods.includes(req.method)) {
    res.setHeader('allow', methods.join(', '))
    return reply(res, 405, { error: '此接口不支持此请求方式。' })
  }

  try {
    startStoryVisualJobs()
    if (!id && req.method === 'GET') return reply(res, 200, listJobs(new URLSearchParams(query).get('contactId')))
    if (!id) {
      const { created, job } = await createJob(await readRequest(req), withPortrait)
      notifyChange(job.contactId)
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
    notifyChange(job.contactId)
    wake()
    return reply(res, action === 'cancel' ? 200 : 202, job)
  } catch (error) {
    const status = Number.isInteger(error?.status) ? error.status : 500
    return reply(res, status, { error: error?.status ? error.message : '无法读取或保存本地图文版式任务。' })
  }
}
