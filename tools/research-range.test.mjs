import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createServer } from 'vite'

const vite = await createServer({configFile:false,server:{middlewareMode:true,hmr:false,watch:null},optimizeDeps:{noDiscovery:true}})
after(() => vite.close())
const load = name => vite.ssrLoadModule('/src/domain/research/'+name+'.ts')
const {analyzeResearch} = await load('analyze')
const {builtinSkills, blankSkill, checkSkill, importSkill, serializeSkill} = await load('skills')
const {candidateIndices, estimateResearch, runResearch, writingMetrics} = await load('runner')
const {planReading,materialize} = await load('reading')
const trip = {...blankSkill('我们什么时候想去看海？'), name:'看海的约定', keywords:['海边','看海'],exclusions:['海报']}

test('writing facts include both sides and time series, without raw text or source identifiers', () => {
  const rows=Array.from({length:24},(_,i)=>({id:'secret-message-'+i,contactId:'secret-contact',sender:i%2?'self':'other',
    at:new Date(Date.UTC(2024,i,3,20,22)).toISOString().slice(0,19),text:'我的私人原话，明天去看海'}))
  for (const skill of [trip,...builtinSkills]) {
    const result=analyzeResearch(skill,rows)
    const facts=writingMetrics(result)
    assert.ok(facts.length>result.metrics.length && facts.length<=60)
    assert.ok(facts.some(f=>f.label.includes(result.table.title)))
    assert.ok(facts.some(f=>f.label.includes(result.charts[1].title)))
    assert.doesNotMatch(JSON.stringify(facts),/私人原话|secret-/)
  }
})

test('100,000 messages include the final event in recall, statistics and the final review batch', () => {
  const rows = Array.from({length:100000}, (_,i)=>({
    id:'msg-'+i, at:new Date(Date.UTC(2026,0,1)+i*60000).toISOString().slice(0,19),
    text:i===99999?'要不放假去看海吧':i%4000===0?'周末去海边':'这周要考试',
    sender:i%2?'other':'self',contactId:'friend',
  }))
  const indices = candidateIndices(trip,rows)
  assert.equal(indices.length,26)
  assert.equal(indices.at(-1),99999)
  const plan = planReading(rows,trip)
  const {start,end}=plan.windows.at(-1)
  const batch = materialize(plan,start,end)
  assert.equal(batch.targetIds.at(-1),'100000')
  assert.equal(batch.messages.at(-1).text, '要不放假去看海吧')
  assert.ok(!('contactId' in batch.messages[0]))
  const report=analyzeResearch(trip,rows)
  assert.equal(report.metrics[0].value,'26 条')
  assert.equal(report.evidence.at(-1).id,'msg-99999')
  assert.equal(report.charts[1].series.flatMap(s=>s.values).reduce((s,n)=>s+n),26)
})

test('long-message context preserves the trigger and omits system notices and excluded candidates', () => {
  const rows = ['[系统消息]明天去海边','明天下课见','前文'.repeat(400)+'去海边'+'后文'.repeat(500),'海边的海报','一起走吧','晚点再说'].map((text,i)=>({
    id:String(i),at:'2026-01-01T15:00:00',text,sender:'self',contactId:'friend',
  }))
  const hits=candidateIndices(trip,rows)
  assert.deepEqual(hits,[2])
  const plan=planReading(rows,trip)
  const batch=materialize(plan,0,plan.pieces.length)
  assert.deepEqual(batch.messages.map(m=>m.text),rows.slice(1).map(m=>m.text))
  assert.equal(batch.messages[1].text,rows[2].text)
  const estimate=estimateResearch(trip,rows.slice(1),'paper')
  assert.equal(estimate.keywordHits,1)
  assert.equal(estimate.readable,5)
  assert.equal(estimate.calls,plan.windows.length+2+3+4)
})

test('invalid methods, code and metadata cannot travel with a saved Skill', () => {
  const clean=serializeSkill({...trip,contactId:'private-id',evidence:['private-text'],builtin:true})
  assert.doesNotMatch(clean,/private-id|private-text|builtin/)
  const copy=importSkill(clean)
  assert.notEqual(copy.id,trip.id)
  assert.deepEqual({...copy,id:trip.id},trip)
  assert.throws(()=>checkSkill({...trip,chart:['bar']}))
  assert.throws(()=>checkSkill({...trip,kind:'constructor'}))
  assert.throws(()=>checkSkill({...trip,goal:'<script>doSomething()</script>'}))
  assert.throws(()=>checkSkill({...trip,goal:'推断好友的性取向'}))
  assert.throws(()=>importSkill('{"format":"wejourney.skill","schema":2}'))
})

test('mixed contacts, out-of-range messages and group chats fail before model or database access',async()=>{
  const options={skill:builtinSkills[0],start:'2026-02-01',end:'2026-02-02',ai:true,demo:true,
    contact:{kind:'private',id:'friend',name:'好友'},messages:[{id:'1',at:'2026-02-01T02:00:00',contactId:'other',sender:'other',text:'晚安'}]}
  await assert.rejects(runResearch(options),/请选择/)
  options.messages[0].contactId='friend'
  await assert.rejects(runResearch({...options,start:'2026-02-02'}),/请选择/)
  await assert.rejects(runResearch({...options,contact:{...options.contact,kind:'group'}}),/请选择/)
})
