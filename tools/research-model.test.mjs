import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { Readable } from 'node:stream'
import { after, test } from 'node:test'
import { pathToFileURL } from 'node:url'

// Exercise the actual middleware without loading a user's settings or calling
// any model provider. All messages, statistics and credentials here are fake.
const root = await mkdtemp(join(tmpdir(), 'wejourney-research-'))
after(async () => {
  if (dirname(root) === tmpdir()) await rm(root, { recursive: true, force: true })
})
for (const folder of ['server', '.wejourney']) await mkdir(join(root, folder))
for (const file of ['modelConnection.mjs', 'researchBudget.mjs', 'researchModel.mjs']) {
  await copyFile(new URL('../server/' + file, import.meta.url), join(root, 'server', file))
}
await writeFile(join(root, '.wejourney/model-settings.json'), JSON.stringify({ model: 'fixture', endpoint: 'https://mock.invalid/model' }))
const { researchModelMiddleware } = await import(pathToFileURL(join(root, 'server/researchModel.mjs')).href)

function answers(t, ...responses) {
  const requests = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, 'https://mock.invalid/model')
    requests.push(JSON.parse(init.body).messages)
    const value = responses.shift()
    if (value instanceof Response) return value
    return Response.json({ choices: [{ message: { content: typeof value === 'string' ? value : JSON.stringify(value) } }] })
  })
  return requests
}
async function post(route, input, options = {}) {
  const req = Readable.from([Buffer.from(JSON.stringify(input))])
  Object.assign(req, { url: '/api/research/' + route, method: 'POST', headers: { host: 'localhost', 'content-type': 'application/json' }, ...options })
  const res = Object.assign(new EventEmitter(), {
    writeHead(status) { this.status = status },
    setHeader() {},
    end(body) { this.data = JSON.parse(body) },
  })
  await researchModelMiddleware(req, res, () => { res.status = -1 })
  return { status: res.status, ...res.data }
}

const skill = {
  id: 'local-only', version: 1, name: '饭局观察', kind: 'dinner', goal: '说过请吃饭，后来兑现了吗',
  keywords: ['我请', '我买单', '谢谢请客'], exclusions: ['他说'], instructions: '区分真实约定与转述，记录明确的兑现。',
  questions: ['有多少次承诺？', '能否确认兑现？'], gapMinutes: 45, chart: 'paired',
}
const messages = ['这次我请，微信号 wxid_private', '别信他说的我请', '那就明天见 13812345678'].map((text, index) =>
  ({ id: 'private-db-key-' + index, at: '2026-08-04T08:10:0' + index, sender: index ? 'other' : 'self', text }))
const targetIds = messages.slice(0, 2).map(m => m.id)
const batch = { skill, messages, targetIds }
const support = { id: 1, label: '承诺', reason: '主动承担这次饭钱', stance: 'support' }
const counter = { id: 2, label: '转述', reason: '引用第三人的说法', stance: 'counter' }
const input = {
  skill, start: '2026-01-01', end: '2026-12-31', messageCount: 21,
  result: {
    metrics: [{ label: '主动请客承诺', value: '3 次' }, { label: '有兑现记录', value: '1 次' }],
    method: '排除转述。', limitations: '缺少线下记录。', evidence: messages,
    references: [{ title: 'private-notes' }], contactName: '敏感全名',
  },
}
const draft = {
  title: '下次请客，后来呢？', abstract: '查到的请客承诺有 {{m1}}，找到兑现记录的有 {{m2}}。',
  sections: [{ heading: '说好的那顿饭', paragraphs: ['我把能对上的承诺和后续摆在了一起。'] }],
  conclusion: '还有些饭局，光凭微信说不准。',
}

test('creator publishes only a validated declarative skill and never forwards previous local metadata', async t => {
  const calls = answers(t, '```json\n' + JSON.stringify({ ...skill, builtin: true, script: 'evil()', keywords: ['我请', '我请'] }) + '\n```',
    { ...skill, kind: 'eval' }, { ...skill, instructions: '<script>evil()</script>' })
  const result = await post('create', { goal: '把之前的方案改成饭局观察', previous: { ...skill, privateKey: 'not-sent' } })
  assert.equal(result.status, 200)
  assert.notEqual(result.skill.id, skill.id)
  assert.equal(result.skill.builtin, undefined)
  assert.equal(result.skill.script, undefined)
  assert.deepEqual(result.skill.keywords, ['我请'])
  assert.doesNotMatch(calls[0][1].content, /not-sent|local-only/)
  assert.equal((await post('create', { goal: skill.goal })).status, 502)
  assert.equal((await post('create', { goal: skill.goal })).status, 502)
})

test('sensitive-identity guessing is rejected before a provider call, explicit self-reports remain scoped', async t => {
  const self = { ...skill, kind: 'topic', name: '本人自述', goal: '只整理本人明确自述的性取向',
    questions: ['有哪些本人自述？'], keywords: ['自述'] }
  const calls = answers(t, self, { events: [support] })
  for (const goal of ['猜猜好友是不是男同', '预测对方的性取向', '判断是否同性恋', 'Guess if my friend is gay']) {
    assert.equal((await post('create', { goal })).status, 400)
  }
  assert.equal(calls.length, 0)
  const result = await post('create', { goal: self.goal })
  assert.equal(result.status, 200)
  assert.match(result.skill.instructions, /不推导个人身份/)
  const classified = await post('classify', { skill: result.skill, messages: [messages[0]], targetIds: [targetIds[0]] })
  assert.equal(classified.events[0].label, '本人自述')
})

test('classifier pseudonymizes IDs, removes contact identifiers, handles counterexamples and restores target order', async t => {
  const calls = answers(t, { events: [counter, { ...support, id: '1', extra: 'private' }] })
  const result = await post('classify', batch)
  assert.equal(result.status, 200)
  assert.deepEqual(result.events, [{ ...support, id: targetIds[0] }, { ...counter, id: targetIds[1] }])
  assert.doesNotMatch(calls[0][1].content, /private-db-key|local-only|wxid_private|13812345678/)
  assert.deepEqual(JSON.parse(calls[0][1].content).targetIds, [1, 2])
})

test('a missing, duplicate, context-only or invalid classification cannot count as a verified event', async t => {
  const calls = answers(t, ...[[counter], [support, support], [support, { ...counter, id: 3 }],
    [{ ...support, label: '其他行为' }, counter], [support, { ...counter, stance: 'guess' }]].map(events => ({ events })))
  for (let i = 0; i < 5; i++) assert.equal((await post('classify', batch)).status, 502)
  for (const bad of [{ targetIds: ['unknown'] }, { targetIds: [targetIds[0], targetIds[0]] },
    { messages: Array(161).fill(messages[0]) }, { messages: [{ ...messages[0], text: '很'.repeat(1001) }] }]) {
    assert.equal((await post('classify', { ...batch, ...bad })).status, 400)
  }
  assert.equal(calls.length, 5)
})

test('author only receives aggregates, resolves trusted metrics and cannot inject statistics, references or raw quotes', async t => {
  const calls = answers(t, { ...draft, references: ['fake'], metrics: [], evidence: messages },
    { ...draft, abstract: '有 {{m7}}。' }, { ...draft, conclusion: '有 95% 的人喜欢我。' },
    { ...draft, title: '“这次我请”' })
  const written = await post('write', input)
  assert.equal(written.status, 200)
  assert.equal(written.abstract, '查到的请客承诺有 3 次，找到兑现记录的有 1 次。')
  assert.doesNotMatch(calls[0][1].content, /private-db-key|wxid_private|private-notes|敏感全名|别信他说/)
  assert.deepEqual(Object.keys(written).sort(), ['abstract', 'conclusion', 'sections', 'status', 'title'])
  for (let i = 0; i < 3; i++) assert.equal((await post('write', input)).status, 502)
})

test('only same-origin local requests reach the provider and errors omit upstream details', async t => {
  const calls = answers(t, new Response('private upstream message', { status: 429 }), 'invalid')
  assert.equal((await post('unrelated', {})).status, -1)
  assert.equal((await post('create', {}, { headers: { host: 'localhost', origin: 'https://untrusted.invalid' } })).status, 403)
  assert.equal((await post('create', {}, { method: 'GET' })).status, 405)
  assert.equal((await post('create', {}, { headers: { host: 'localhost', 'content-type': 'text/plain' } })).status, 415)
  assert.equal(calls.length, 0)
  const result = await post('create', { goal: skill.goal })
  assert.equal(result.status, 429)
  assert.doesNotMatch(result.error, /private upstream/)
  assert.equal((await post('create', { goal: skill.goal })).status, 502)
})

const study = {
  ...skill, kind: 'topic', name: '口味研究', goal: '朋友对哪些食物有明确偏好？', keywords: [],
  focus: 'other', grouping: 'episode', literature: 'conversational preference extraction',
  questions: ['朋友点单时怎样作出选择？'], instructions: '区分本次选择与长期喜好。',
  dimensions: [{ name:'日常选择', rule:'本人主动点单。' }, { name:'明确喜好', rule:'自己明确表达喜欢某种食物。' }],
}
const windowInput = { skill:study, messages, targetIds:messages.slice(1).map(m=>m.id) }
const event = { id:2, sourceIds:[1,2], label:'日常选择', subject:'拉面', stance:'support', reason:'本人点单。' }

test('creator can design full-reading dimensions without presupposing search phrases',async t=>{
  const calls=answers(t,study,{...study,dimensions:[]},{...study,dimensions:[study.dimensions[0],study.dimensions[0]]},
    {...study, literature:'https://bad.invalid'}, {...study,grouping:'code'}, {...study,focus:'friend'})
  const response=await post('create',{ goal:study.goal })
  assert.equal(response.status,200)
  for (const key of ['dimensions','keywords','literature','grouping','focus']) assert.deepEqual(response.skill[key],study[key])
  for(let i=0;i<5;i++) assert.equal((await post('create',{ goal:study.goal })).status,502)
  assert.equal(calls.length,6)
})

test('extraction reads the target range, restores provenance and keeps multiple subjects',async t=>{
  const second={...event,label:'明确喜好',subject:'拌面',stance:'unclear'}
  const calls=answers(t,{checked:2,events:[event,second]},{checked:2,events:[]})
  const response=await post('extract',windowInput)
  assert.equal(response.status,200)
  assert.deepEqual(response.events,[event,second].map(item=>({...item,id:messages[1].id,sourceIds:targetIds})))
  assert.equal(response.checked,2)
  const sent=JSON.parse(calls[0][1].content)
  assert.deepEqual(sent.targetIds,[2,3])
  assert.deepEqual(sent.labels,['日常选择','明确喜好'])
  assert.equal(sent.messages.length,3)
  assert.doesNotMatch(calls[0][1].content,/private-db-key|local-only|wxid_private|13812345678/)
  assert.deepEqual(await post('extract',windowInput),{status:200,checked:2,events:[]})
})

test('unverified coverage, missing evidence, wrong speakers and invalid categories cannot enter an event cache',async t=>{
  const invalid=[{checked:1,events:[]},{events:[]},{checked:2},...[{id:1},{sourceIds:[1]},{sourceIds:[1,2,4]},
    {sourceIds:[2,2]},{sourceIds:[0,2]},{label:'未知类别'},{reason:'可推断性取向'},{subject:'<script>test</script>'},
    {stance:'likely'}].map(patch=>({checked:2,events:[{...event,...patch}]})),{checked:2,events:[event,event]}]
  const calls=answers(t,...invalid,{checked:2,events:[event]})
  for(const output of invalid) assert.equal((await post('extract',windowInput)).status,502,JSON.stringify(output))
  const result=await post('extract',{...windowInput,skill:{...study,focus:'self'}})
  assert.equal(result.status,502)
  assert.match(result.error,/发言归属/)
  assert.equal((await post('extract',{...windowInput,targetIds:['not-present']})).status,400)
  assert.equal((await post('extract',{...windowInput, messages:[...messages,{...messages[0],id:'new',text:'字'.repeat(3801)}]})).status,400)
  assert.equal(calls.length,invalid.length+1)
})

const material={
  ...input, result:{...input.result,
    observations:[{...event,sender:'other',id:'local-id',sourceIds:targetIds,text:'private quote',subject:'拌面',reason:'提议聚餐，联络人 wxid_hidden'}],
    sources:[{title:'Dialogue analysis', note:'用于界定一次独立的话题。', url:'https://private.invalid/source'}],
    caseStudy:true,
  },
}

test('writer receives only selected observations and method notes, and resolves citations against that list',async t=>{
  const calls=answers(t,{...draft,abstract:'有 3 次承诺。',sections:[{ heading:'如何辨别',paragraphs:['这次按话题分组[1]，同一顿饭只记一回。'] }]})
  const result=await post('write',material)
  assert.equal(result.status,200)
  assert.match(result.sections[0].paragraphs[0],/\[1\]/)
  assert.equal(result.abstract,'有 3 次承诺。')
  const sent=JSON.parse(calls[0][1].content)
  assert.deepEqual(sent.sources,[{index:1,title:'Dialogue analysis',note:'用于界定一次独立的话题。'}])
  assert.equal(sent.observations[0].subject,'拌面')
  assert.equal(sent.caseStudy,true)
  assert.doesNotMatch(calls[0][1].content,/private-db-key|wxid_|13812345678|private quote|local-id|private\.invalid|private-notes|敏感全名|别信他说/)
})

test('writer retries malformed prose once with a field-specific explanation and never echoes the rejected draft',async t=>{
  const calls=answers(t,{...draft,sections:[{heading:'举个例子',paragraphs:['我找了 99 次饭馆。']}]},draft,
    {...draft,abstract:'未提供的方法[3]。'},draft,'invalid-json',draft)
  for(const issue of [/第 1 节第 1 段.*未核验的数字/,/摘要.*文献编号/,/JSON/]){
    const result=await post('write',material)
    assert.equal(result.status,200)
    assert.equal(result.repaired,true)
    assert.match(JSON.parse(calls.at(-1)[1].content).correction,issue)
    assert.doesNotMatch(JSON.stringify(calls.at(-1)),/饭馆|未提供的方法|invalid-json/)
  }
  assert.equal(calls.length,6)
})

test('writer reports the validation category on a repeated failure and never retries upstream errors',async t=>{
  const calls=answers(t,{...draft,abstract:'“没有证据的原话”'},{...draft,conclusion:'没有证据的“对话”'},
    new Response('do not echo',{status:429}))
  const bad=await post('write',material)
  assert.equal(bad.status,502)
  assert.match(bad.error,/自动修订一次.*结语.*引语/)
  assert.doesNotMatch(bad.error,/没有证据/)
  const upstream=await post('write',material)
  assert.equal(upstream.status,429)
  assert.match(upstream.error,/上限/)
  assert.equal(calls.length,3)
})

test('an interrupted provider response cannot be mistaken for a complete reading',async t=>{
  answers(t, Response.json({choices:[{finish_reason:'length',message:{content:'{"checked":2,"events":[]}'}}]}))
  const result=await post('extract',windowInput)
  assert.equal(result.status,502)
  assert.match(result.error,/长度限制/)
})

test('provider failures identify a safe recovery category without disclosing provider details', async t=>{
  const statuses=[[400,424],[401,424],[402,424],[403,424],[404,424],[429,429],[413,413],[500,503],[502,503],[503,503],[504,504]]
  const calls=answers(t,...statuses.map(([status])=>new Response('private chat and API key',{status,statusText:'secret endpoint'})))
  for(const [status,expected] of statuses) {
    const result=await post('extract',windowInput)
    assert.equal(result.status,expected)
    if(status!==413) assert.match(result.error,new RegExp('HTTP '+status))
    assert.doesNotMatch(result.error,/private|secret|mock.invalid|private-db-key/)
  }
  assert.equal(calls.length,statuses.length)
})
