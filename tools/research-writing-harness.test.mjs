import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { after, test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { authorPlan, inquiryPlan } from '../server/researchModel.mjs'

const skill = {
  name:'聊过的排位赛', kind:'topic', goal:'回忆我们聊过的游戏', intent:'study', focus:'both', style:'essay',
  dimensions:[{ name:'临场变化', rule:'有明确的先后行动。' }], keywords:[], exclusions:[],
  instructions:'分清计划与实际结果。', questions:['谁临时改了主意？'], gapMinutes:60, chart:'bar',
}
const first = { sender:'self', at:'2025-01-01T13:00:00', text:'下午准备打到7星', id:'private-01' }
const later = { sender:'other', at:'2025-01-01T13:03:00', text:'明天再排吧 wxid_private 13812345678', localFile:'do-not-send' }
const observation = { sender:'self', at:first.at, label:'临场变化', subject:'说好的排位', reason:'先定目标，朋友接着改约。', stance:'support',
  context:[first, later], id:'db-key' }
const outline = [{ title:'你先改约了', angle:'分清两人的想法。', indices:[1], interval:'3 分钟', privateId:'archive-key' },
  { title:'我又提起这件事', angle:'另一次开口。', indices:[2] }]
const input = { skill, messageCount:10, start:'2025-01-01', end:'2025-02-20', result:{
  editorial:true, metrics:[{ label:'前后发言间隔', value:'3 分钟' }], method:'按发言时间对照。', limitations:'只处理文字。',
  observations:[observation,{...observation,subject:'重提旧约',reason:'主动再次邀约。',context:[{...first,text:'明天约一场？'}]}], outline,
} }
const planned = patch => authorPlan({...input, result:{...input.result, ...patch}})
const part = { heading:'你先改约了', paragraphs:['我刚定下 {{d:7星}} 的目标，过了 {{m1}}，你就把排位改到明天。'] }
const second = { heading:'又是我先开口', paragraphs:['后来再约，还是我先提的。'] }
const draft = { title:'排位总在明天', abstract:'论排位，没开打就能改主意。', sections:[part,second], conclusion:'下回你先来约。' }

test('a writing outline carries bounded attributed turns and never forwards archive identifiers',()=>{
  const contexts = Array.from({length:10},(_,i)=>({...first,text:i===1?'钻石3':'排位'}))
  const {payload} = planned({observations:[{...observation,context:contexts},input.result.observations[1]]})
  assert.equal(payload.observations[0].at,first.at)
  assert.equal(payload.observations[0].context.length,10)
  assert.equal(payload.observations[0].context[0].at,first.at)
  assert.equal(payload.outline[0].intervalKey,'m1')
  assert.deepEqual(payload.outline[0].details,['钻石3'])
  assert.doesNotMatch(JSON.stringify(planned({}).payload),/archive-key|db-key|private-01|do-not-send|wxid_|13812345678/)
  const bad = [{outline:[{...outline[0],indices:[0]}]},{outline:[{...outline[0],indices:[1,1]}]},
    {outline:[{...outline[0],indices:[3]}]},{outline:[{...outline[0],interval:'8 分钟'}]},
    {observations:Array(81).fill({...observation,context:[]})},{observations:Array(13).fill(observation)},
    {observations:[{...observation,context:Array(11).fill(first)},observation]},
    {observations:[{...observation,context:[{...first,at:'2025-02-30T01:00:00'}]},observation]},
    {observations:[{...observation,at:'2025-03-01T01:00:00'},observation]},
    {sectionOnly:true},{review:'false'},{callLimit:0},{callLimit:4},{drafts:[part]}]
  for(const patch of bad)assert.throws(()=>planned(patch),{status:400})
})

test('section writing preserves keys for assembly, verifies provenance again, and binds the final paragraphs to chapters',()=>{
  const section = planned({sectionOnly:true,outline:[outline[0]]})
  const data = section.parse({sections:[{...part,unexpected:'hide-me'}]})
  assert.deepEqual(data,{sections:[{...part,chapterIndex:0}]})
  const plan = planned({drafts:[{...data.sections[0],extra:'hide-me'},null]})
  assert.doesNotMatch(JSON.stringify(plan.payload),/hide-me/)
  const final = plan.parse(draft)
  assert.deepEqual(final.sections.map(s=>s.chapterIndex),[0,1])
  assert.match(final.sections[0].paragraphs[0],/7星.*3 分钟/)
  assert.deepEqual(plan.parse(draft,true).sections[0].paragraphs,part.paragraphs)
  assert.throws(()=>planned({drafts:[null,part]}),{status:400})
  for(const bad of [{abstract:'凭空写 {{d:7星}}。'},{sections:[part]}, {sections:[second,part]},
    {sections:[part,{...second,paragraphs:['还是过了 {{m1}}。']}]},
    {sections:[{...part,chapterIndex:1},second]}, {sections:[{...part,paragraphs:['他上了 {{d:8星}}。']},second]},
    {sections:[{...part,paragraphs:['他打到 8 星了。']},second]}, {abstract:'我用了 {{m8}}。'}])
    assert.throws(()=>plan.parse({...draft,...bad}),{status:502})
})

test('an inquiry can only point at this round’s transient references and cannot call arbitrary tools',()=>{
  const input = {skill, round:1, final:false, limit:2, events:[], messages:[{...first,id:'1'},{...later,id:'2'}],history:[]}
  const plan = inquiryPlan(input)
  const result = {requests:[{tool:'context',id:1},{tool:'search',query:'排位'},{tool:'day',day:'2025-01-01'},{tool:'related',id:2}],
    chapters:[{title:'改天再约',angle:'临时改了主意',ids:['1','2'],compare:['2','1']}], summary:'先核对改约的经过。'}
  assert.deepEqual(plan.parse(result).chapters[0].compare,['1','2'])
  assert.doesNotMatch(JSON.stringify(plan.payload),/wxid_|do-not-send|13812345678/)
  for(const op of [{tool:'fetch',url:'https://invalid.invalid'},{tool:'related',id:3},{tool:'day',day:'2025-02-29'},{tool:'search',query:'wxid_private'}])
    assert.throws(()=>plan.parse({...result,requests:[op]}),{status:502})
  assert.throws(()=>inquiryPlan({...input,final:true}).parse(result),{status:502})
  assert.throws(()=>plan.parse({...result,chapters:[{...result.chapters[0],ids:['1']}]}),{status:502})
  assert.throws(()=>inquiryPlan({...input,messages:[first]}),{status:400})
})

// A private copy of the middleware can never use the configured API in tests.
const root = await mkdtemp(join(tmpdir(), 'wejourney-writing-'))
after(()=>rm(root,{recursive:true,force:true}))
for(const folder of ['server','.wejourney'])await mkdir(join(root,folder))
for(const file of ['modelConnection.mjs','researchBudget.mjs','researchModel.mjs'])await copyFile(new URL('../server/'+file,import.meta.url),join(root,'server',file))
await writeFile(join(root,'.wejourney/model-settings.json'),JSON.stringify({model:'test',endpoint:'https://mock.invalid/write'}))
const {researchModelMiddleware} = await import(pathToFileURL(join(root,'server/researchModel.mjs')).href)
async function write(patch) {
  const req=Readable.from([Buffer.from(JSON.stringify({...input,result:{...input.result,...patch}}))])
  Object.assign(req,{method:'POST',url:'/api/research/write',headers:{host:'localhost','content-type':'application/json'}})
  const res=Object.assign(new EventEmitter(),{writeHead(status){this.status=status},end(value){this.value=JSON.parse(value)}})
  await researchModelMiddleware(req,res,()=>assert.fail('unexpected routing'))
  return {status:res.status,...res.value}
}
test('the writer respects a hard per-request call cap including correction and review',async t=>{
  const invalid = {...draft,abstract:'猜测有 99 次。'}
  const answers=[draft,invalid,invalid,draft,draft,invalid,{sections:[part]}]
  let calls=0
  t.mock.method(globalThis,'fetch',async url=>{
    assert.equal(url,'https://mock.invalid/write')
    calls++
    return Response.json({choices:[{message:{content:JSON.stringify(answers.shift())}}]})
  })
  const single=await write({review:false,callLimit:3})
  assert.equal(single.modelCalls,1)
  assert.equal(single.status,200)
  const capped=await write({callLimit:1})
  assert.equal(capped.status,502)
  assert.equal(capped.modelCalls,1)
  const repaired=await write({callLimit:2})
  assert.equal(repaired.repaired,true)
  assert.equal(repaired.modelCalls,2)
  assert.equal(repaired.edited,undefined)
  const reviewed=await write({callLimit:2})
  assert.equal(reviewed.editFailed,true)
  assert.equal(reviewed.modelCalls,2)
  assert.equal(reviewed.abstract,draft.abstract)
  const sec=await write({callLimit:3,sectionOnly:true,outline:[outline[0]]})
  assert.equal(sec.modelCalls,1)
  assert.deepEqual(sec.sections[0].paragraphs,part.paragraphs)
  assert.equal(calls,7)
})
