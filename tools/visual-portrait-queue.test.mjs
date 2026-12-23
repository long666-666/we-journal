import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Readable } from 'node:stream'
import { after, test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import ts from 'typescript'

// Isolate the queue and model settings from any real books or providers.
const root = await mkdtemp(join(tmpdir(), 'wejourney-portrait-queue-'))
const server = join(root, 'server')
const data = join(root, '.wejourney')
await Promise.all([mkdir(server), mkdir(data)])
const dbPath = join(data, 'visual.sqlite')
process.env.WEJOURNEY_STORY_VISUAL_JOBS_DB = dbPath
for (const name of ['modelConnection.mjs', 'generationSettings.mjs', 'storyVisualJobs.mjs', 'imageModel.mjs']) {
  await copyFile(new URL('../server/' + name, import.meta.url), join(server, name))
}
await Promise.all([
  writeFile(join(data, 'model-settings.json'), JSON.stringify({ endpoint: 'https://mock.invalid/model', model: 'text' })),
  writeFile(join(data, 'image-settings.json'), JSON.stringify({ endpoint: 'https://mock.invalid/v1', model: 'gpt-image' })),
])
const { storyVisualJobsMiddleware } = await import(pathToFileURL(join(server, 'storyVisualJobs.mjs')).href)
after(async () => {
  if (dirname(root) === tmpdir()) await rm(root, { recursive: true, force: true }).catch(() => {})
})

const route = '/api/journal/visual-jobs'
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAOQ3Y3QAAAAASUVORK5CYII='
const portraitReference = 'data:image/png;base64,' + png
const sections = ['a', 'b', 'c'].map(id => ({ id, title: '一起散步 ' + id, entries: [{ text: '天黑前沿着小路走了一圈。' }] }))
const book = { contactId: 'test-contact', bookTitle: '合成记录', sections }

async function call(path, body, expectedStatus = 200) {
  const req = Object.assign(Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []), {
    url: route + path, method: body ? 'POST' : 'GET', headers: { host: 'localhost', 'content-type': 'application/json' },
  })
  const res = Object.assign(new EventEmitter(), {
    writeHead(status) { this.status = status },
    end(raw) { this.value = JSON.parse(raw) },
  })
  await storyVisualJobsMiddleware(req, res, () => assert.fail('unhandled visual queue endpoint'))
  assert.equal(res.status, expectedStatus, JSON.stringify(res.value).slice(0, 180))
  return res.value
}

async function until(check) {
  const deadline = Date.now() + 5_000
  while (Date.now() < deadline) {
    const value = await check()
    if (value) return value
    await delay(15)
  }
  assert.fail('visual queue did not reach expected state')
}

test('client serializes one confirmed portrait and submits through a versioned endpoint', async t => {
  const source = await readFile(new URL('../src/domain/storyVisualJobs.ts', import.meta.url), 'utf8')
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } })
  const { createStoryVisualJob } = await import('data:text/javascript;base64,' + Buffer.from(outputText).toString('base64'))
  const requests = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    requests.push({ url, body: init.body })
    return Response.json({ id: 'test-id' })
  })
  const args = ['test-contact', '合成记录', '', sections, new AbortController().signal, '', false, []]
  await createStoryVisualJob(...args, [portraitReference, undefined, portraitReference])
  await createStoryVisualJob(...args, [undefined])
  assert.equal(requests[0].url, route + '/with-portrait')
  assert.equal(requests[0].body.split(portraitReference).length - 1, 1)
  assert.deepEqual(JSON.parse(requests[0].body).referenceSectionIds, ['a', 'c'])
  assert.equal(requests[1].url, route)
  assert.ok(!('portraitReference' in JSON.parse(requests[1].body)))
  await assert.rejects(createStoryVisualJob(...args, [portraitReference, portraitReference + 'x']), /同一张/)
  assert.equal(requests.length, 2)
})

test('portrait versioning isolates old workers, reserves selected chapters and retains one copy through retry', async t => {
  const requests = []
  let activeEdits = 0
  let hold = true
  let triedFailure = false
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const payload = typeof init.body === 'string' ? JSON.parse(init.body) : init.body
    requests.push({ url, payload })
    if (url.endsWith('/model')) {
      const input = JSON.parse(payload.messages[1].content)
      assert.doesNotMatch(JSON.stringify(input), /data:image|base64|人物参考图|portraitReference/)
      return Response.json({ choices: [{ message: { content: JSON.stringify({
        prompt: '沿着小路走 ' + input.title, evidence: '沿着小路', decision: 'generate',
      }) } }] })
    }
    if (url.endsWith('/images/edits')) {
      const image = payload.get('image')
      assert.equal(image.type, 'image/png')
      assert.equal(Buffer.from(await image.arrayBuffer()).toString('base64'), png)
      assert.match(payload.get('prompt'), /唯一参考图画的是好友/)
      activeEdits++
      try {
        while (hold) await delay(5, null, { signal: init.signal })
        if (payload.get('prompt').includes('一起散步 a') && !triedFailure) {
          triedFailure = true
          return Response.json({ error: 'fixture failure' }, { status: 429 })
        }
      } finally {
        activeEdits--
      }
    }
    if (url.endsWith('/images/generations')) {
      assert.match(payload.prompt, /一起散步 b/)
      assert.doesNotMatch(payload.prompt, /参考图/)
    }
    return Response.json({ data: [{ b64_json: png }] })
  })
  const payload = { ...book, portraitReference, referenceSectionIds: ['c', 'a'] }
  await call('', payload, 400)
  await call('/with-portrait', { ...payload, referenceSectionIds: ['unknown'] }, 400)
  await call('/with-portrait', { ...payload, portraitReference: portraitReference.replace('image/png', 'image/jpeg') }, 400)
  const first = await call('/with-portrait', payload, 201)
  assert.match(first.id, /^ref-/)
  assert.equal(first.status, 'queued')
  await until(() => activeEdits === 2)
  const db = new DatabaseSync(dbPath, { readOnly: true })
  try {
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM story_visual_jobs WHERE status IN ('queued','running')").get().count, 0)
    assert.equal(db.prepare('SELECT status FROM story_visual_jobs WHERE id = ?').get(first.id).status, 'running_reference')
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM story_visual_portraits WHERE job_id = ?').get(first.id).count, 1)
    const duplicate = await call('/with-portrait', { ...payload, referenceSectionIds: ['a', 'c'] })
    assert.equal(duplicate.id, first.id)
    assert.doesNotMatch(JSON.stringify(duplicate), /data:image/)
    hold = false
    const partial = await until(async () => {
      const value = await call('/' + first.id)
      return value.status === 'partial' && value
    })
    assert.equal(partial.failed, 1)
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM story_visual_portraits WHERE job_id = ?').get(first.id).count, 1)
    await call('/' + first.id + '/retry', {}, 202)
    await until(async () => (await call('/' + first.id)).status === 'completed')
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM story_visual_portraits WHERE job_id = ?').get(first.id).count, 0)
    assert.equal(requests.filter(request => request.url.endsWith('/model')).length, 3)
    assert.equal(requests.filter(request => request.url.endsWith('/images/edits')).length, 3)
    assert.equal(requests.filter(request => request.url.endsWith('/images/generations')).length, 1)
  } finally {
    hold = false
    db.close()
  }
})
