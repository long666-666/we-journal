import assert from 'node:assert/strict'
import {test,after} from 'node:test'
import {EventEmitter} from 'node:events'
import {Readable} from 'node:stream'
import {copyFile,mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {scopePlan,inquiryPlan} from '../server/researchModel.mjs'

const skill={ name:'聊过的游戏', kind:'topic', intent:'study', goal:'聊聊王者荣耀', chart:'bar', gapMinutes:30,
  exclusions:[], questions:['我们说到了哪些游戏经历？'], instructions:'分清计划与实际经历。' }
const events=['排位','另一款游戏','未说清的输赢'].map((subject,i)=>({
  id:['13','4','202'][i],sender:i?'other':'self',at:'2026-02-01T21:10:0'+i,subject,
  label:'游戏经历',reason:'在聊天里提起。',privateId:'local-only',text:'private-turn',contactName:'private-name',
}))
const input={skill,events}
const answer={checked:3,exclude:['4'],unclear:['202']}

test('topic review returns one decision per original event in input order, sharing only event summaries',()=>{
  const plan=scopePlan(input)
  assert.deepEqual(plan.parse({...answer,events:[{id:'999'}],text:'not forwarded'}),{checked:3,decisions:['keep','exclude','unclear']})
  assert.deepEqual(plan.parse({checked:3,exclude:[],unclear:[]}).decisions,['keep','keep','keep'])
  assert.doesNotMatch(JSON.stringify(plan.payload),/local-only|private-turn|private-name/)
  const inquiry=inquiryPlan({...input,events:events.map(e=>({...e,stance:'support'})),round:1,final:false,limit:3,messages:[]})
  for(const prompt of [plan.prompt,inquiry.prompt]) {
    assert.match(prompt,/王者万象棋/)
    assert.match(prompt,/平台/)
    assert.match(prompt,/旅程/)
    assert.match(prompt,/无关|吐槽/)
  }
})
test('missing coverage, output collisions and out-of-scope event numbers are rejected',()=>{
  const plan=scopePlan(input)
  for(const bad of [{checked:2},{exclude:[4,'4']},{exclude:['4','202']},{unclear:[0]},{exclude:['1']},
    {unclear:null},{exclude:undefined},{exclude:'4'},{unclear:[false]},{checked:'3'}])
    assert.throws(()=>plan.parse({...answer,...bad}),{status:502})
  assert.equal(plan.repair,undefined)
})
test('rejects duplicate and invalid input keys, excess batches, wrong speakers and out-of-purpose studies before calling',()=>{
  const many=Array.from({length:101},(_,i)=>({...events[0],id:String(1+i)}))
  assert.equal(scopePlan({...input,events:many.slice(0,100)}).payload.events.length,100)
  for(const bad of [many,[],[events[0],events[0]],...[{sender:'third'},{at:'2026-02-30T01:01:01'},{id:'local-id'},
    {reason:'x'.repeat(121)},{label:'<script>malicious</script>'}].map(patch=>[{...events[0],...patch}])])
    assert.throws(()=>scopePlan({skill,events:bad}),{status:400})
  for(const patch of [{kind:'dinner'},{intent:'reference'},{intent:'behavior',anchor:'公开角色'},{dimensions:[{name:'本人自述',rule:'仅自述'}]}])
    assert.throws(()=>scopePlan({...input,skill:{...skill,...patch}}),{status:400})
})

// Private fixture settings and an intercepted fetch keep this test offline.
const root=await mkdtemp(join(tmpdir(),'wejourney-topic-scope-'))
after(()=>rm(root,{recursive:true,force:true}))
for(const folder of ['server','.wejourney'])await mkdir(join(root,folder))
for(const file of ['modelConnection.mjs','researchBudget.mjs','researchModel.mjs'])await copyFile(new URL('../server/'+file,import.meta.url),join(root,'server',file))
await writeFile(join(root,'.wejourney/model-settings.json'),JSON.stringify({model:'test',endpoint:'https://mock.invalid/scope'}))
const {researchModelMiddleware}=await import(pathToFileURL(join(root,'server/researchModel.mjs')).href)
async function post() {
  const req=Readable.from([Buffer.from(JSON.stringify(input))])
  Object.assign(req,{method:'POST',url:'/api/research/scope',headers:{host:'localhost','content-type':'application/json'}})
  const res=Object.assign(new EventEmitter(),{writeHead(status){this.status=status},end(value){this.value=JSON.parse(value)}})
  await researchModelMiddleware(req,res,()=>assert.fail('unexpected route'))
  return {status:res.status,...res.value}
}
test('the scope endpoint consumes only one model call per batch, including invalid responses',async t=>{
  let calls=0
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    assert.equal(url,'https://mock.invalid/scope')
    assert.doesNotMatch(options.body,/local-only|private-turn|private-name/)
    const value=++calls===1?answer:{...answer,checked:1}
    return Response.json({choices:[{message:{content:JSON.stringify(value)}}]})
  })
  assert.deepEqual(await post(),{status:200,checked:3,decisions:['keep','exclude','unclear']})
  assert.equal((await post()).status,502)
  assert.equal(calls,2)
})
