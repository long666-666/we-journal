import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'vite'
const server=await createServer({configFile:false,server:{middlewareMode:true,hmr:false,watch:null},optimizeDeps:{noDiscovery:true}})
after(()=>server.close())
const load=name=>server.ssrLoadModule('/src/domain/research/'+name+'.ts')
const {readAll,planReading}=await load('reading')
const {investigate,ResearchIndex,canInvestigate}=await load('investigate')
const {StudyMeter,defaultBudget,inputEstimate}=await load('budget')
const {runResearch,estimateResearch,readLogs}=await load('runner')
const {effectiveSkill,blankSkill}=await load('skills')
const {catalog}=await load('literature')
const scope={contactId:'private-contact',start:'2026-05-01',end:'2026-05-02'}
const skill=effectiveSkill({...blankSkill('聊王者荣耀时发生了什么？'),name:'翻翻排位记录',keywords:['排位'],dimensions:[{name:'一起玩',rule:'只记实际提到的内容'}]})
const rows=['快来玩排位','今天没时间','[图片]','你换英雄了吗','昨天的排位还是没打成','今晚一起试试'].map((text,i)=>({
  id:'private-turn-'+i,contactId:scope.contactId,sender:i%2?'other':'self',text,at:'2026-05-0'+(i<4?1:2)+'T18:0'+i+':00'
}))
const events=[0,4].map(i=>({...rows[i],sourceIds:[rows[i].id,rows[i+1].id],label:'一起玩',subject:i?'第二天':'邀约',reason:'提到了排位',stance:'support'}))
const signal=new AbortController().signal
test('tools cannot cross study boundaries, expose IDs or read media placeholders',()=>{
  const idx=new ResearchIndex(rows,events,scope)
  assert.throws(()=>new ResearchIndex([...rows,{...rows[0],contactId:'someone-else'}],events,scope),/好友/)
  assert.throws(()=>new ResearchIndex(rows,events,{...scope,end:scope.start}),/时间/)
  assert.throws(()=>new ResearchIndex(rows,[{...events[0],sourceIds:['other-id']}],scope),/选区/)
  const visible=new Set(['1','2'])
  assert.deepEqual(idx.lookup({tool:'day',day:'2025-05-01'},visible),[])
  assert.deepEqual(idx.lookup({tool:'day',day:'2026-05-02'},visible),[4,5])
  assert.deepEqual(idx.lookup({tool:'context',id:'5'},visible),[])
  assert.deepEqual(idx.lookup({tool:'context',id:'1'},visible),[0,1,3])
  assert.ok(idx.lookup({tool:'related',id:'1'},visible).includes(4))
  assert.ok(idx.lookup({tool:'search',query:'排 位'},visible).includes(4))
  assert.equal(idx.chapter({title:'标题',angle:'角度',ids:['5']},visible,skill),undefined)
  assert.deepEqual(Object.keys(idx.point(0)).sort(),['at','id','sender','text'])
  assert.equal(idx.point(0).id,'1')
  assert.throws(()=>idx.point(2))
  assert.equal(canInvestigate({...skill,goal:'整理本人明确自述'}),false)
})
test('editor can discover a later exchange missed by extraction, compare dates, and never count a lookup as a new observation',async()=>{
  const meter=new StudyMeter(),log=[]
  const result=await investigate(skill,rows,events.slice(0,1),scope,meter,signal,async body=>{
    assert.doesNotMatch(JSON.stringify(body),/private-|contactId/)
    if(body.round===1) return {requests:[{tool:'search',query:'打成'},{tool:'search',query:'打成'}],chapters:[],summary:'无需记录这段文字'}
    assert.ok(body.messages.some(m=>m.id==='5'))
    return {requests:[],chapters:[{title:'没打成的那局',angle:'后来呢',ids:['5','1'],compare:['5','1']},
      {title:'越界',angle:'假的',ids:['700']}],summary:'保密'}
  },s=>log.push(s))
  assert.equal(meter.calls,2)
  assert.equal(result.chapters.length,1)
  assert.deepEqual(result.chapters[0].compare,[rows[0].id,rows[4].id])
  assert.equal(result.chapters[0].interval,'1 天 4 分钟')
  assert.deepEqual(result.chapters[0].points.map(p=>p.id),[rows[0].id,rows[1].id,rows[4].id])
  assert.doesNotMatch(log.join(''),/无需记录|保密|打成|private/)
  assert.equal(log.filter(x=>x.includes('检索短词')).length,1)
})
test('fallback is grounded, cancellation wins and a single remaining call is kept for writing',async()=>{
  const fallback=await investigate(skill,rows,events,scope,new StudyMeter(),signal,async()=>{throw Error('service secret')})
  assert.match(fallback.fallback,/补查未完成/)
  assert.equal(fallback.chapters.length,2)
  assert.doesNotMatch(JSON.stringify(fallback),/service secret/)
  const controller=new AbortController()
  await assert.rejects(investigate(skill,rows,events,scope,new StudyMeter(),controller.signal,async()=>{controller.abort();throw Error()}),{name:'AbortError'})
  const budget={...defaultBudget,maxCalls:1}
  const onlyWrite=new StudyMeter(budget)
  await investigate(skill,rows,events,scope,onlyWrite,signal,async()=>assert.fail())
  assert.equal(onlyWrite.calls,0)
  const estimate=estimateResearch(skill,rows,'paper',{...defaultBudget,rounds:0,edit:false})
  assert.equal(estimate.calls,estimate.batches+1)
  const one=inputEstimate({a:'你好'})
  const meter=new StudyMeter({...budget,maxCalls:5,maxTokens:one*2})
  const first=meter.reserve({a:'你好'},3)
  assert.equal(first.limit,2)
  assert.throws(()=>meter.reserve({a:'你好'}),/预算/)
  first.settle(1);first.settle(1)
  assert.equal(meter.calls,1)
  assert.equal(meter.tokens,one)
})
test('the complete study uses scoped handles, chapter-only source bundles, and cached reads on rerun',async t=>{
  const cache=new Map(),saved=[],calls=[]
  const storage={getCheck:async key=>cache.get(key),saveCheck:async(k,v)=>cache.set(k,v),saveReport:async(_,v)=>saved.push(v)}
  const options={skill,contact:{id:scope.contactId,kind:'private',name:'虚拟用户'},messages:rows,start:scope.start,end:scope.end,mode:'deep',demo:true}
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    const method=url.split('/').pop()
    if(method==='model')return Response.json({model:'fake',endpoint:'https://example.invalid',configured:true})
    const input=JSON.parse(init.body)
    assert.doesNotMatch(init.body,/private-turn|private-contact|虚拟用户/)
    calls.push(method)
    if(method==='extract')return Response.json({checked:5,events:[1,4].map(id=>({id:String(id),label:'一起玩',reason:'说排位',subject:'邀约',stance:'support',sourceIds:[String(id),String(id+1)]}))})
    if(method==='inquire')return Response.json({requests:[],chapters:[{title:'约着玩',angle:'起因',ids:['1']},{title:'后来呢',angle:'下文',ids:['5']}],summary:'查验完毕'})
    assert.equal(method,'write')
    const {result}=input
    if(result.sectionOnly){
      assert.deepEqual(result.outline[0].indices,[1])
      assert.equal(result.observations.length,1)
      assert.equal(result.observations[0].context.length,2)
      return Response.json({sections:[{heading:'开头',paragraphs:['经过']}],modelCalls:1})
    }
    assert.equal(result.drafts.length,2)
    assert.equal(result.callLimit,3)
    return Response.json({title:'今晚到底打不打',abstract:'没赶上',sections:result.drafts.map((d,i)=>({...d,chapterIndex:i})),conclusion:'再约',modelCalls:2,edited:true})
  })
  const report=await runResearch(options,storage)
  assert.equal(report.ai,true,report.authorError)
  assert.equal(report.investigation.calls,6)
  assert.equal(report.investigation.chapters.length,2)
  assert.equal(report.coverage.reviewed,5)
  assert.equal(report.messageCount,6)
  assert.equal(report.contactName,'虚拟用户')
  assert.match(readLogs()[0].history.join(''),/2026-05-01/)
  assert.doesNotMatch(JSON.stringify(readLogs()[0]),/虚拟用户|private-|你换英雄/)
  assert.ok(catalog(skill).some(r=>r.url?.includes('1492631')))
  assert.equal((await runResearch(options,storage)).coverage.cached,1)
  assert.equal(calls.filter(c=>c==='extract').length,1)
  assert.equal(saved.length,2)
  assert.notEqual(saved[0].id,saved[1].id)
})
test('a slow, dense batch is halved once after another succeeds, while global failures are not amplified',async()=>{
  const all=Array.from({length:640},(_,i)=>({...rows[0],id:String(i)}))
  const p=planReading(all,skill)
  let slow=0
  const out=await readAll(p,skill,{},signal,async batch=>{
    if(batch.targetIds[0]===String(p.windows[1].start+1)&&slow++===0)throw Object.assign(Error('本批研究请求超时。'),{status:504})
    return {checked:batch.targetIds.length,events:[]}
  },{get:async()=>undefined,save:async()=>{}},()=>{},1)
  assert.equal(out.split,1)
})


test('a final empty outline supersedes earlier suggestions and a keyword can seed a missing event',async()=>{
  const empty=await investigate(skill,rows,events,scope,new StudyMeter(),signal,async body=>body.round===1
    ?{requests:[{tool:'context',id:'1'}],chapters:[{title:'准备去',angle:'先看看',ids:['1']}],summary:''}
    :{requests:[],chapters:[],summary:'证据不足'})
  assert.equal(empty.insufficient,true)
  assert.equal(empty.chapters.length,0)
  const fromSearch=await investigate(skill,rows,[],scope,new StudyMeter(),signal,async body=>{
    assert.deepEqual(body.messages.map(m=>m.id),['1','5'])
    return {requests:[],chapters:[{title:'只有邀约',angle:'缺少结果',ids:['1']}],summary:''}
  },()=>{},[0,4])
  assert.equal(fromSearch.chapters.length,1)
})
test('topic review excludes other subjects without creating new facts, reuses checks and cannot mix contacts',async()=>{
  const {reviewScope}=await load('scope')
  const {writingBrief,chooseObservations}=await load('materials')
  const cache=new Map(),store={getCheck:async key=>cache.get(key),saveCheck:async(k,v)=>cache.set(k,v)}
  let calls=0
  const screen=async body=>{
    calls++
    assert.doesNotMatch(JSON.stringify(body),/private-|sourceIds|contactId/)
    assert.deepEqual(body.events.map(e=>e.id),['1','2'])
    return {checked:2,decisions:['keep','exclude']}
  }
  const check=contact=>reviewScope(skill,rows,events,{contact},store,new StudyMeter(),signal,screen,()=>{})
  const result=await check('a')
  assert.equal(result.events[1].outsideTopic,true)
  assert.equal(result.events[1].stance,'counter')
  assert.equal(chooseObservations(result.events).length,1)
  assert.equal(writingBrief({events:result.events}).observations.length,1)
  assert.equal(events[1].stance,'support')
  assert.deepEqual(await check('a'),result)
  assert.equal(calls,1)
  await check('b')
  assert.equal(calls,2)
  const idx=new ResearchIndex(rows,result.events,scope)
  assert.ok(!idx.lookup({tool:'search',query:'排位'},new Set()).includes(4))
  await assert.rejects(reviewScope(skill,rows,events,{},store,new StudyMeter(),signal,async()=>({checked:2,decisions:['keep']}),()=>{}),/不完整/)
})
test('chapter attribution follows the focused speaker with all perspectives on the anchored turn',async()=>{
  const {writingBrief}=await load('materials')
  const ix=new ResearchIndex(rows,events,scope)
  const c=ix.chapter({title:'邀约',angle:'回应',ids:['2','1']},new Set(['1','2']),{...skill,focus:'self'})
  assert.equal(c.ids[0],rows[0].id)
  const brief=writingBrief({investigation:{chapters:[c]},events:[events[0],{...events[0],label:'后来',stance:'counter'}]})
  assert.deepEqual(brief.outline[0].indices,[1,2])
  assert.equal(brief.observations[0].sender,'self')
  assert.equal(brief.observations[1].stance,'counter')
  assert.doesNotMatch(JSON.stringify(brief),/private-/)
})
