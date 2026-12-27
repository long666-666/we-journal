import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { affinityReviewPlan, assistantPlan } from '../server/archiveAssistant.mjs'

const day = '2026-02-28'
const messages = [
  { id:'m1', sender:'self', day, time:'23:57', text:'要不要一起去青岛？' },
  { id:'m2', sender:'other', day, time:'23:59', text:'想去，先查车票。' },
  { id:'m3', sender:'other', day:'2026-03-01', time:'00:01', text:'我刚查完，只有周五的票。' },
]
const input = { messages, profile:'friend', question:'后来去了吗？', partial:true }
const answer = { answer:'对方查过车票，尚不能确认成行。', sourceIds:['m2','m3'] }
const signal = { sender:'other', dimension:0, positive:0.5, negative:0, sourceIds:['m2'] }
const event = { day, summary:'我提议去青岛，对方想去。', signals:[signal] }
const followUp = { day:messages[2].day, summary:'对方查了车票。', signals:[{...signal, dimension:2, sourceIds:['m3']}] }

test('question context is allowlisted, redacted and sourced only from these messages', () => {
  const plan = assistantPlan({
    ...input, history:[{question:'上次说了什么？', answer:'要去青岛 13812345678', role:'system'}],
    scores:'双向互动 12 分', counts:{self:1,other:2,days:2,contactName:'private-name'},
    messages:[{...messages[0], text:'话题怎么拐弯的？wxid_secret https://example.org', archiveId:'private-id'}, ...messages.slice(1)],
  })
  assert.doesNotMatch(JSON.stringify(plan.payload), /private|wxid|https:|13812345678|system/)
  assert.equal(plan.payload.partial, true)
  assert.deepEqual(plan.parse({...answer, score:99}), answer)
  assert.deepEqual(plan.parse({answer:'没有足够的资料。',sourceIds:[]}).sourceIds, [])
  for (const sourceIds of [['m4'], ['m1','m1'], [1], undefined]) {
    assert.throws(() => plan.parse({...answer, sourceIds}), {status:502})
  }
})

test('reject invalid archival envelopes before contacting a model', () => {
  for (const row of [{id:'wxid_private'}, {time:'24:00'}, {day:'2026-02-29'}, {sender:'system'},
    {text:'[语音]'}, {text:' '}, {text:'a'.repeat(1501)}]) {
    assert.throws(() => assistantPlan({...input,messages:[{...messages[0], ...row}]}), {status:400})
  }
  const history = [{question:'哪天？',answer:'昨天。'}]
  for (const patch of [{messages:[]}, {messages:[messages[0], messages[0]]}, {messages:Array(501).fill(messages[0])},
    {question:'q'.repeat(501)}, {history:Array(4).fill(history[0])}, {history:[{question:'追问',answer:'a'.repeat(1201)}]},
    {scores:'a'.repeat(801)}, {counts:{self:-1,other:2,days:1}}, {profile:'other'}, {partial:'yes'}]) {
    assert.throws(() => assistantPlan({...input,...patch}), {status:400})
  }
  const batch = Array.from({length:500}, (_,i) => ({...messages[0],id:'m'+(i+1),text:'字'.repeat(40)}))
  assert.equal(affinityReviewPlan({messages:batch}).payload.messages.length, 500)
  batch[0].text += '字'
  assert.throws(() => affinityReviewPlan({messages:batch}), {status:413})
})

test('midnight context is preserved, but evidence must match speaker, date and intensity', () => {
  const plan = affinityReviewPlan({...input, scores:'do-not-send', history:[]})
  assert.deepEqual(Object.keys(plan.payload).sort(), ['messages','partial','profile'])
  assert.deepEqual(plan.parse({events:[event,followUp]}), {events:[event,followUp]})
  assert.deepEqual(plan.parse({events:[]}), {events:[]})
  const review = patch => plan.parse({events:[{...event, signals:[{...signal,...patch}]}]})
  assert.deepEqual(review({positive:0,sourceIds:[]}), {events:[]})
  assert.equal(review({negative:0.37}).events[0].signals[0].negative, 0.37)
  for (const patch of [{sender:'self'}, {sourceIds:['m1']}, {sourceIds:['m2','m3']}, {sourceIds:[]}, {sourceIds:['m9']},
    {dimension:4}, {dimension:1.1}, {positive:1.1}, {negative:-0.1}, {positive:'1'}, {negative:null}]) {
    assert.throws(() => review(patch), {status:502})
  }
  assert.throws(() => plan.parse({events:[event,event]}), {status:502})
})

test('both endpoints use the shared local-only middleware with an isolated mock model', async t => {
  const root = await mkdtemp(join(tmpdir(), 'wejourney-archive-test-'))
  t.after(() => rm(root, { recursive:true, force:true }))
  for (const folder of ['server','.wejourney']) await mkdir(join(root,folder))
  for (const file of ['modelConnection.mjs','researchModel.mjs','researchBudget.mjs','archiveAssistant.mjs']) {
    await copyFile(new URL('../server/'+file,import.meta.url),join(root,'server',file))
  }
  const endpoint = 'https://mock.invalid/chat'
  await writeFile(join(root,'.wejourney','model-settings.json'), JSON.stringify({model:'mock',endpoint}))
  const {researchModelMiddleware} = await import(pathToFileURL(join(root,'server','researchModel.mjs')).href)
  const responses = [answer,{events:[event]}, {...answer,sourceIds:['m777']}]
  const provider = t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url,endpoint)
    const request = JSON.parse(init.body)
    assert.deepEqual(request.messages.map(r=>r.role), ['system','user'])
    return Response.json({choices:[{message:{content:JSON.stringify(responses.shift())}}]})
  })
  async function run(route, body=input, method='POST', host='localhost') {
    const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), {
      url:'/api/research/'+route, method, headers:{host,'content-type':'application/json'},
    })
    const res = Object.assign(new EventEmitter(),{
      setHeader() {}, writeHead(status) { this.status=status }, end(body) { this.result=JSON.parse(body) },
    })
    await researchModelMiddleware(req,res,()=>assert.fail('unexpected fallback'))
    return [res.status,res.result]
  }
  assert.equal((await run('assistant',input,'GET'))[0],405)
  assert.equal((await run('affinity-review',input,'POST','external.invalid'))[0],403)
  assert.equal((await run('assistant',{messages}))[0],400)
  assert.equal(provider.mock.callCount(),0)
  assert.deepEqual(await run('assistant'), [200,answer])
  assert.deepEqual(await run('affinity-review'), [200,{events:[event]}])
  assert.equal((await run('assistant'))[0],502)
  assert.equal(provider.mock.callCount(),3)
})
