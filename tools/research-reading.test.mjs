import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'vite'
const server=await createServer({configFile:false,server:{middlewareMode:true,hmr:false,watch:null},optimizeDeps:{noDiscovery:true}})
after(()=>server.close())
const load=name=>server.ssrLoadModule('/src/domain/research/'+name+'.ts')
const {planReading,readAll,materialize}=await load('reading')
const {mergeObservations,buildStudy,returningSubjects}=await load('events')
const {checkSkill,blankSkill,effectiveSkill,serializeSkill,importSkill}=await load('skills')
const {estimateResearch,writingMetrics}=await load('runner')
const {collectLiterature,supplementReferences}=await load('literature')
const plan=effectiveSkill({...blankSkill('我们的个人偏好是什么？'),name:'偏好研究',keywords:['我最喜欢']})
const samples=n=>Array.from({length:n},(_,i)=>({id:'msg-'+i,contactId:'tmp',sender:i%2?'self':'other',text:'今天还是点上次那家吧',at:new Date(Date.UTC(2025,0,1)+i*1000).toISOString().slice(0,19)}))
const observation=(id,changes={})=>({id,sourceIds:[id],label:plan.dimensions[3].name,stance:'support',subject:'晚饭',reason:'本人主动选择',...changes})
test('recurring topics use supported dates of the same sender, keeping first and last anchors',()=>{
  const event=(id,day,extra={})=>({...observation(id),sender:'self',at:'2026-03-'+day+'T08:00:00',...extra})
  const groups=returningSubjects([event('last','25'),event('first','02',{subject:'晚 饭!'}),event('again','02'),
    event('ignored','26',{stance:'unclear'}),event('counter','27',{stance:'counter'}),event('other','28',{sender:'other'})])
  assert.equal(groups.length,1)
  assert.equal(groups[0].days,2)
  assert.equal(groups[0].first.id,'first')
  assert.equal(groups[0].last.id,'last')
})
const empty=()=>({accepted:0,rejected:0,uncertain:0,cached:0,total:0,readable:0,reviewed:0,merged:0,keywordHits:0,batches:0})
const newCache=()=>{const cache=new Map();return {get:async key=>cache.get(key),save:async(k,d)=>cache.set(k,d)}}
const signal=new AbortController().signal

test('100,000 text messages including zero keyword matches are primary exactly once, with no truncation',()=>{
  const msgs=samples(100000)
  msgs[251].text='[图片]'
  msgs[252].text='[语音]'
  msgs[253].text='嗯'
  msgs[264].text='上次'.repeat(16000)+'最后这个句子不能消失'
  const result=planReading(msgs,plan)
  assert.equal(result.readable,99998)
  let at=0
  for(const {start,end} of result.windows) {
    assert.equal(start,at)
    const block=materialize(result,start,end)
    assert.equal(block.targetIds.length,end-start)
    assert.ok(block.targetIds.length<=320 && block.messages.length<=400)
    assert.ok(block.messages.every(m=>m.text.length<=3800 && !('origin' in m) && !('contactId' in m)))
    at=end
  }
  assert.equal(at,result.pieces.length)
  assert.equal(result.pieces.filter(m=>m.origin==='msg-264').map(m=>m.text).join(''),msgs[264].text)
  assert.equal(result.pieces.at(-1).origin,'msg-99999')
  const estimate=estimateResearch(plan,msgs,'deep')
  assert.equal(estimate.keywordHits,0)
  assert.equal(estimate.batches,result.windows.length)
  assert.equal(estimate.minimumCalls,result.windows.length+1)
  assert.equal(estimate.calls,result.windows.length+2+3+4)
  assert.equal(estimateResearch(plan,msgs.slice(0,10),'local').calls,0)
})

test('parallel reading restores order, retries incomplete ranges only and reuses exact cached batches',async()=>{
  const messages=samples(1350)
  const p=planReading(messages,plan), cache=newCache()
  let invocations=0,active=0,peak=0,fail=true
  const read=async batch=>{
    invocations++
    active++;peak=Math.max(peak,active)
    await new Promise(r=>setTimeout(r,Math.max(1,5-invocations)))
    active--
    if(fail) {fail=false;return {checked:0,events:[]}}
    return {checked:batch.targetIds.length,events:[observation(batch.targetIds[0])]}
  }
  const first=await readAll(p,plan,'provider',signal,read,cache,()=>{})
  assert.ok(peak<=3 && peak>1)
  assert.equal(first.split,1)
  assert.equal(first.events.length,p.windows.length+1)
  assert.deepEqual(first.events.map(e=>e.id),first.events.map(e=>e.id).sort((a,b)=>Number(a.slice(4))-Number(b.slice(4))))
  const calls=invocations
  const repeat=await readAll(p,plan,'provider',signal,read,cache,()=>{})
  assert.equal(repeat.cached,p.windows.length)
  assert.equal(invocations,calls)
  assert.deepEqual(repeat.events,first.events)
  messages[1].text='另外一件事'
  await readAll(planReading(messages,plan),plan,'provider',signal,read,cache,()=>{})
  assert.equal(invocations,calls+1)
})
test('partial, forged and aborted responses cannot enter a completed study',async()=>{
  const p=planReading(samples(3),plan)
  for(const value of [{checked:1,events:[]},{checked:3,events:[observation('1',{sourceIds:['1','9']})]},{checked:3,events:[observation('3',{label:'自造类别'})]}])
    await assert.rejects(readAll(p,plan,{},signal,async()=>value,newCache(),()=>{}),/未完成/)
  const cancel=new AbortController()
  cancel.abort()
  await assert.rejects(readAll(p,plan,{},cancel.signal,async()=>{throw Error('must not run')},newCache(),()=>{}),{name:'AbortError'})
})
const failure=(status,message='模型服务暂时不可用。')=>Object.assign(Error(message),{status})
const completed=batch=>({checked:batch.targetIds.length,events:[observation(batch.targetIds[0])]})
test('gateway errors retry the same range once, never splitting a transient failure',async()=>{
  const p=planReading(samples(160),plan)
  const calls=[]
  const result=await readAll(p,plan,{},signal,async batch=>{
    calls.push(batch.targetIds)
    if(calls.length===1) throw failure(503)
    return completed(batch)
  },newCache(),()=>{})
  assert.equal(calls.length,2)
  assert.deepEqual(calls[0],calls[1])
  assert.equal(result.split,0)
  assert.equal(result.events.length,1)
})
test('auth, invalid settings, and quota failures never retry or split',async()=>{
  const p=planReading(samples(160),plan)
  for(const error of [failure(424),failure(401),failure(403),failure(429),failure(502,'模型请求达到上限'),failure(500,'无法读取本机保存的模型设置。')]) {
    let calls=0
    await assert.rejects(readAll(p,plan,{},signal,async()=>{calls++;throw error},newCache(),()=>{}),/未完成/)
    assert.equal(calls,1)
  }
})
test('aborting during backoff cancels the retry and leaves no completed range',async()=>{
  const p=planReading(samples(40),plan), controller=new AbortController()
  let calls=0
  await assert.rejects(readAll(p,plan,{},controller.signal,async()=>{
    calls++
    setTimeout(()=>controller.abort(),10)
    throw failure(504)
  },newCache(),()=>{}),{name:'AbortError'})
  assert.equal(calls,1)
})
test('an isolated outage preserves all other ranges and a resumed study only reads the missing one',async()=>{
  const p=planReading(samples(1300),plan),cache=newCache()
  let calls=0
  await assert.rejects(readAll(p,plan,{},signal,async batch=>{
    calls++
    if(batch.targetIds[0]==='1') throw failure(502,'模型服务未完成本次分析。')
    return completed(batch)
  },cache,()=>{}),/重试会复用/)
  assert.equal(calls,p.windows.length+1)
  const result=await readAll(p,plan,{},signal,async batch=>{
    calls++
    assert.equal(batch.targetIds[0],'1')
    return completed(batch)
  },cache,()=>{})
  assert.equal(result.cached,p.windows.length-1)
  assert.equal(calls,p.windows.length+2)
})
test('prolonged outages stop scheduling requests, without fanning out into split windows',async()=>{
  const p=planReading(samples(10000),plan)
  let calls=0
  await assert.rejects(readAll(p,plan,{},signal,async()=>{
    calls++
    throw failure(503)
  },newCache(),()=>{}),/已完成 0/)
  assert.ok(calls<=8)
})
test('events keep all anchors, separate speakers and topics, merge repeats and retain conflicts as uncertain',()=>{
  const rows=samples(9)
  rows[6].at='2025-01-01T12:00:00'
  rows[7].at='2025-01-01T12:03:00'
  rows[8].at='2025-01-02T12:03:00'
  const raw=[observation('msg-0'),observation('msg-1'),observation('msg-2',{sourceIds:['msg-2','msg-3']}),
    observation('msg-2',{subject:'饮料'}),observation('msg-4'),observation('msg-4',{stance:'counter'}),
    observation('msg-6'),observation('msg-8')]
  const result=mergeObservations(plan,rows,raw)
  assert.equal(result.accepted,6)
  assert.equal(result.merged,5)
  assert.equal(result.uncertain,1)
  assert.deepEqual(result.events[0].sourceIds,['msg-0','msg-2','msg-3'])
  assert.equal(mergeObservations({...plan,grouping:'day'},rows,raw).merged,4)
  assert.equal(mergeObservations({...plan,grouping:'message'},rows,raw).merged,6)
  assert.equal(mergeObservations({...plan,focus:'other'},rows,raw).merged,4)
  const report=buildStudy(plan,rows,raw,empty())
  assert.ok(report.metrics.some(m=>m.label.includes('跨日')&&m.value==='1 个'))
  assert.ok(!JSON.stringify(writingMetrics(report)).includes('msg-'))
  assert.ok(report.charts.length>0 && report.events.length>0)
})
test('small cases suppress charts and ratios, including focused local matching',()=>{
  const rows=samples(4)
  const report=buildStudy(plan,rows,[observation('msg-0')],empty())
  assert.equal(report.caseStudy,true)
  assert.equal(report.charts.length,0)
  assert.equal(report.table.rows.length,0)
  assert.ok(!JSON.stringify(report.metrics).includes('%'))
  const local=buildStudy({...plan,focus:'other'},rows,undefined,empty(),[0,2])
  assert.ok(local.caseStudy && local.evidence.every(e=>e.sender==='other'))
})
test('v1 packages gain dimensions without mutating original, and v2 rules are validated and portable',()=>{
  const legacy={...blankSkill('虚构角色称呼'),name:'称呼',keywords:[]}
  const designed=effectiveSkill(checkSkill(legacy))
  assert.ok(designed.dimensions.some(d=>d.name==='接梗'))
  assert.equal(legacy.dimensions,undefined)
  assert.deepEqual(importSkill(serializeSkill(designed)).dimensions,designed.dimensions)
  assert.throws(()=>checkSkill({...plan,dimensions:[plan.dimensions[1],plan.dimensions[1]]}))
  assert.throws(()=>checkSkill({...plan,literature:'name@private.example'}))
})
test('literature request contains only the public query and a failed search retains relevant sources',async t=>{
  t.mock.method(globalThis,'fetch',async (url,init)=>{
    assert.equal(url,'/api/research/literature')
    assert.deepEqual(JSON.parse(init.body),{query:plan.literature})
    return Response.json({error:'test'},{status:504})
  })
  const result=await collectLiterature(plan,'paper',signal)
  assert.equal(result.references.length,2)
  assert.ok(result.references.every(r=>r.source==='catalog'&&r.url.startsWith('https:')))
  assert.match(result.note,/超时/)
  await collectLiterature(plan,'local',signal)
  assert.equal(fetch.mock.callCount(),1)
})
test('supplement preserves in-text citation numbers, skips duplicate papers and keeps data provenance last',async()=>{
  const {references}=await collectLiterature(plan,'deep',signal)
  const archive={title:'数据来源 · 聊天',source:'archive'}
  const duplicate={title:'Li et al. (2023). DiaASQ: A Benchmark of Conversational Aspect-based Sentiment Quadruple Analysis',source:'crossref',url:'https://doi.org/10.18653/v1/2023.findings-acl.849'}
  const extra={title:'New reading',source:'crossref',url:'https://doi.org/10.1111/example'}
  const original=[...references,archive]
  const updated=supplementReferences(original,[...references,duplicate,extra])
  assert.equal(updated.added,1)
  assert.deepEqual(updated.references,[...references,extra,archive])
  assert.deepEqual(supplementReferences(updated.references,[extra,...references]).references,updated.references)
  assert.equal(original.length,3)
})
