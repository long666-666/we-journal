import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { Readable } from 'node:stream'
import { after, test } from 'node:test'
import { pathToFileURL } from 'node:url'

// Run the actual planner and middleware against isolated settings. No real
// provider, account, book, or billing endpoint is needed for this test.
const root = await mkdtemp(join(tmpdir(), 'journey-scenes-'))
after(async () => {
  if (dirname(root) === tmpdir()) await rm(root, { recursive: true, force: true })
})
for (const folder of ['server', '.wejourney']) await mkdir(join(root, folder))
for (const filename of ['modelConnection.mjs', 'imageModel.mjs']) {
  await copyFile(new URL('../server/' + filename, import.meta.url), join(root, 'server', filename))
}
for (const name of ['model', 'image']) {
  const config = { model: name === 'image' ? 'gpt-image-1' : 'test', endpoint: 'https://mock.invalid/' + name }
  await writeFile(join(root, '.wejourney', name + '-settings.json'), JSON.stringify(config))
}
const { prepareStoryVisualPrompt, generateStoryVisualImage, imageModelMiddleware } =
  await import(pathToFileURL(join(root, 'server/imageModel.mjs')).href)
const signal = new AbortController().signal
const chapter = { title: '写了多少字？', paragraphs: ['大纲还是零字，打算先看完《蛊真人》。'] }

function provider(t, answer) {
  const requests = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    requests.push(JSON.parse(init.body))
    if (url === 'https://mock.invalid/image') return Response.json({ data: [{ b64_json: 'iVBORw0KGgo=' }] })
    assert.equal(url, 'https://mock.invalid/model')
    return Response.json({ choices: [{ message: { content: JSON.stringify(answer) } }] })
  })
  return requests
}

async function manualImage(payload) {
  const req = Readable.from([Buffer.from(JSON.stringify(payload))])
  Object.assign(req, { url: '/api/images/generate', method: 'POST', headers: { host: 'localhost', 'content-type': 'application/json' } })
  const res = Object.assign(new EventEmitter(), {
    writeHead(status) { this.status = status },
    end(body) { this.result = JSON.parse(body) },
  })
  await imageModelMiddleware(req, res, () => assert.fail('unhandled route'))
  assert.equal(res.status, 200)
  assert.match(res.result.image, /^data:image\/png/)
}

test('queue keeps a specific book and an action, with role context only in the text request', async t => {
  const characterContext = '我/self 短发，好友/other 戴眼镜。'
  const requests = provider(t, { decision: 'generate', evidence: '蛊真人', prompt: '短发读者翻看《蛊真人》，山雾从书页漫出。wxid_not_public', summary: characterContext })
  const plan = await prepareStoryVisualPrompt({ ...chapter, characterContext }, signal)
  const [rules, source] = requests[0].messages
  assert.match(rules.content, /不.*猜性别/)
  assert.equal(JSON.parse(source.content).characterContext, characterContext)
  assert.equal(plan.scene, true)
  assert.match(plan.prompt, /《蛊真人》/)
  assert.doesNotMatch(JSON.stringify(plan), /wxid_|好友\/other|禁止人物|只画一件/)
  await generateStoryVisualImage(plan.prompt, signal)
  assert.equal(requests[1].prompt, plan.prompt)
  assert.equal(requests[1].background, undefined)
  assert.equal(requests[1].size, '1024x1024')
})

test('manual artwork may show people, an imagined shop, and its exact sign', async t => {
  const requests = provider(t, { decision: 'generate', evidence: '程序员炒饭', prompt: '想象中的夜市，摊主颠锅，招牌写“程序员炒饭”。' })
  const plan = await prepareStoryVisualPrompt({ title: '程序员炒饭', paragraphs: ['打趣毕业后开个店。'], force: true,
    characterContext: '甲'.repeat(1100) }, signal)
  assert.equal(JSON.parse(requests[0].messages[1].content).characterContext.length, 1000)
  assert.equal(plan.objectPlacement, 'inline')
  assert.match(plan.prompt, /想象中的夜市.*程序员炒饭/)
  assert.match(plan.prompt, /中央约七成/)
  await manualImage({ purpose: 'journal-scene', prompt: plan.prompt })
  assert.equal(requests[1].prompt, plan.prompt)
  assert.equal(requests[1].background, undefined)
})

test('a theme found only in background information cannot authorize an unrelated scene', async t => {
  provider(t, { decision: 'generate', evidence: '滑雪', prompt: '滑雪的人。' })
  await assert.rejects(prepareStoryVisualPrompt({ ...chapter, characterContext: '喜欢滑雪' }, signal), /原文依据/)
})

test('both providers receive known casting even when the planner omits it, including same-gender friends', async t => {
  const requests = provider(t, { decision: 'generate', evidence: '蛊真人', prompt: '两位好友对着大纲讨论。' })
  const characterContext = '我/self：性别男，大学生。好友/other：性别男，短发。'
  const plan = await prepareStoryVisualPrompt({ ...chapter, characterContext }, signal)
  await generateStoryVisualImage(plan.prompt, signal)
  assert.match(requests[1].prompt, /叙述者为男性，好友为男性。两人同时出现时均为男性/)
  assert.doesNotMatch(requests[1].prompt, /self|other|大学生|短发/)
  const mixed = await prepareStoryVisualPrompt({ ...chapter, characterContext: '我/self：性别女。好友/other：性别未确定。' }, signal)
  assert.match(mixed.prompt, /叙述者为女性，好友性别未确定，只用中性背影/)
})

test('explicit cover generation keeps transparent standalone artwork separate from scenes', async t => {
  const requests = provider(t, { prompt: '一枚红色邮票。' })
  const plan = await prepareStoryVisualPrompt({ purpose: 'journal-cover', title: '封面物件',
    paragraphs: ['红色邮票'], characterContext: '私密信息' }, signal)
  assert.doesNotMatch(requests[0].messages[1].content, /私密信息/)
  await manualImage({ purpose: 'journal-cover', prompt: plan.prompt })
  assert.equal(requests[1].background, 'transparent')
  assert.doesNotMatch(requests[1].prompt, /叙事插画/)
})
