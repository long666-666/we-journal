import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { copyFile, mkdir, mkdtemp, readFile, rmdir, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { after, test } from 'node:test'
import { pathToFileURL } from 'node:url'

const root = await mkdtemp(join(tmpdir(), 'wejourney-image-edit-'))
const modules = ['modelConnection.mjs', 'imageModel.mjs']
const settings = join(root, '.wejourney', 'image-settings.json')
await mkdir(join(root, 'server'))
await mkdir(join(root, '.wejourney'))
await Promise.all(modules.map(file => copyFile(new URL('../server/' + file, import.meta.url), join(root, 'server', file))))
await writeFile(settings, JSON.stringify({
  endpoint: 'https://mock.invalid/custom/v1/images/generations',
  model: 'gpt-image-1.5',
  key: 'test-key',
}))
after(async () => {
  await Promise.all(modules.map(file => unlink(join(root, 'server', file))))
  await unlink(settings)
  await rmdir(join(root, 'server'))
  await rmdir(join(root, '.wejourney'))
  await rmdir(root)
})

const { generateStoryVisualImage, imageModelMiddleware } = await import(pathToFileURL(join(root, 'server/imageModel.mjs')).href)
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAOQ3Y3QAAAAASUVORK5CYII='
const original = 'data:image/png;base64,' + png
const referenceFile = await readFile(new URL('../public/art/ayuan.webp', import.meta.url))
const reference = 'data:image/webp;base64,' + referenceFile.toString('base64')

async function call(url, input, headers = {}) {
  const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(input))]), {
    url, method: 'POST', headers: { host: 'localhost', 'content-type': 'application/json', ...headers },
  })
  const res = Object.assign(new EventEmitter(), {
    writeHead(status) { this.status = status },
    end(body) { this.result = JSON.parse(body) },
  })
  await imageModelMiddleware(req, res, () => assert.fail('unhandled route'))
  return { status: res.status, result: res.result }
}

function provider(t, respond = () => Response.json({ data: [{ b64_json: png }] })) {
  const requests = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    requests.push({ url, ...init })
    return respond(url, init)
  })
  return requests
}

async function sourceImages(form) {
  const files = [...form.entries()].filter(([name]) => name === 'image' || name === 'image[]').map(([, file]) => file)
  return Promise.all(files.map(async file => ({ type: file.type, bytes: Buffer.from(await file.arrayBuffer()) })))
}

test('text-only generation keeps its wire format and portrait uses an independent prompt', async t => {
  const requests = provider(t)
  const generated = await call('/api/images/generate', { prompt: '旧版兼容测试' })
  assert.deepEqual(generated, { status: 200, result: { image: original } })
  assert.deepEqual(JSON.parse(requests[0].body), {
    model: 'gpt-image-1.5', prompt: '旧版兼容测试', size: '1024x1024', n: 1,
  })
  assert.match(requests[0].url, /\/images\/generations$/)
  const portrait = await call('/api/images/generate', { purpose: 'portrait', prompt: '短发，黑色眼镜' })
  assert.equal(portrait.status, 200)
  assert.match(JSON.parse(requests[1].body).prompt, /单人的原创彩色漫画肖像[\s\S]*短发，黑色眼镜/)
})

test('image edit uploads the original before references and preserves the provider key', async t => {
  const requests = provider(t)
  const edited = await call('/api/images/edit', { prompt: '改成蓝色外套', image: original, references: [reference] })
  assert.deepEqual(edited, { status: 200, result: { image: original } })
  const [{ url, body, headers }] = requests
  assert.equal(url, 'https://mock.invalid/custom/v1/images/edits')
  assert.equal(headers.authorization, 'Bearer test-key')
  assert.ok(body instanceof FormData)
  assert.deepEqual(body.getAll('image[]').length, 2)
  assert.match(body.get('prompt'), /第一张图是要修改的原图[\s\S]*改成蓝色外套/)
  assert.deepEqual(await sourceImages(body), [
    { type: 'image/png', bytes: Buffer.from(png, 'base64') },
    { type: 'image/webp', bytes: referenceFile },
  ])
  const one = await call('/api/images/edit', { prompt: '换成水彩', image: original })
  assert.equal(one.status, 200)
  assert.equal(requests.at(-1).body.getAll('image').length, 1)
})

test('scene reference generation and the queue use the multipart provider without discarding chosen images', async t => {
  const requests = provider(t)
  const scene = await call('/api/images/generate', { prompt: '树下聊天', purpose: 'journal-scene', references: [reference] })
  assert.equal(scene.status, 200)
  assert.equal(await generateStoryVisualImage('海边散步', new AbortController().signal, { references: [reference, original] }), original)
  assert.ok(requests.every(request => request.url.endsWith('/images/edits')))
  assert.match(requests[0].body.get('prompt'), /人物视觉参考[\s\S]*树下聊天/)
  assert.match(requests[1].body.get('prompt'), /人物视觉参考[\s\S]*海边散步/)
  assert.deepEqual(await sourceImages(requests[1].body), [
    { type: 'image/webp', bytes: referenceFile },
    { type: 'image/png', bytes: Buffer.from(png, 'base64') },
  ])
})

test('unsupported providers are explicit and never trigger a text-only retry', async t => {
  const requests = provider(t, () => Response.json({ error: { message: 'Model does not support image editing.' } }, { status: 400 }))
  const edited = await call('/api/images/edit', { prompt: '改成蓝色外套', image: original })
  assert.equal(edited.status, 501)
  assert.equal(edited.result.code, 'IMAGE_EDIT_UNSUPPORTED')
  assert.match(edited.result.error, /images\/edits/)
  assert.equal(requests.length, 1)
  assert.match(requests[0].url, /\/images\/edits$/)
})

test('reject invalid source images, over-limit references, and cross-origin requests without provider calls', async t => {
  const requests = provider(t)
  const cases = [
    [{ prompt: '编辑', image: 'https://example.invalid/image.png' }, 400],
    [{ prompt: '编辑', image: original.replace('image/png', 'image/jpeg') }, 400],
    [{ prompt: '编辑', image: original, references: Array(4).fill(reference) }, 400],
    [{ prompt: '编辑', image: 'data:image/png;base64,' + 'A'.repeat(8_388_609) }, 413],
  ]
  for (const [input, status] of cases) assert.equal((await call('/api/images/edit', input)).status, status)
  const blocked = await call('/api/images/edit', { prompt: '编辑', image: original }, { origin: 'https://example.invalid' })
  assert.equal(blocked.status, 403)
  assert.equal(requests.length, 0)
})
