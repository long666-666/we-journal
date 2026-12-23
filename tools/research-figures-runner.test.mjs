import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createServer } from 'vite'
import { authorPlan } from '../server/researchModel.mjs'

const vite = await createServer({configFile:false,server:{middlewareMode:true,hmr:false,watch:null},optimizeDeps:{noDiscovery:true}})
after(()=>vite.close())
const load=name=>vite.ssrLoadModule('/src/domain/research/'+name+'.ts')
const {readLogs,runResearch,writePaper}=await load('runner')
const {defaultBudget,StudyMeter}=await load('budget')
const {blankSkill}=await load('skills')
const start='2026-01-01',end='2026-05-31'
const contact={id:'private-contact',name:'私有名称',kind:'private'}
const messages=Array.from({length:30},(_,i)=>({
  id:'private-msg-'+i,contactId:contact.id,sender:i%2?'other':'self',
  text:i%2?'去看海吧':'看海的事定了吗',
  at:new Date(Date.UTC(2026,Math.floor(i/6),1,10,0,20*(i%6))).toISOString().slice(0,19),
}))
const skill={...blankSkill('什么时候又聊起了看海的事？'),name:'看海的事',keywords:['看海'],grouping:'message',
  dimensions:[{name:'约看海',rule:'直接提到看海的打算'}],analyses:['months','moments','responses']}
const options={skill,start,end,contact,messages,demo:true,budget:{...defaultBudget,edit:false}}
const storage={getCheck:async()=>undefined,saveCheck:async()=>{},saveReport:async()=>{}}
const article={title:'说走就走吗',abstract:'你又问起了看海的事。',conclusion:'我们还没定下日子。'}
const section={heading:'你又提起了',paragraphs:['那次我们说好了，等放假再去。']}
const noChapters=new StudyMeter({...defaultBudget,sectionWriting:false,edit:false})

test('the run saves verified plots after investigation and only sends selected summaries on existing calls',async t=>{
  const requests=[],writes=[]
  let saved
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    const name=url.split('/').pop()
    requests.push(name)
    if(name==='model')return Response.json({configured:true,model:'mock',endpoint:'https://example.invalid'})
    const body=JSON.parse(init.body)
    if(name==='extract')return Response.json({checked:body.targetIds.length,events:body.targetIds.map(id=>({
      id,sourceIds:[id],label:'约看海',reason:'提到看海',subject:'看海',stance:'support',
    }))})
    if(name==='inquire')return Response.json({requests:[],chapters:[
      {title:'开头',angle:'谁先提起',ids:['1','2','3'],compare:['1','2']},
      {title:'后来',angle:'又约了一次',ids:['7','8','9'],compare:['7','9']},
    ]})
    assert.equal(name,'write')
    const {result}=body
    writes.push(body)
    const plan=authorPlan(body)
    if(result.sectionOnly){
      const key=result.outline[0].title==='开头'?'months':'responses'
      const interval=plan.payload.outline[0].intervalKey
      return Response.json(plan.parse({sections:[{...section,paragraphs:['前后隔了{{'+interval+'}}。'],figureKeys:[key]}]}))
    }
    return Response.json(plan.parse({...article,sections:result.drafts.map(({heading,paragraphs})=>({heading,paragraphs}))}))
  })
  const report=await runResearch({...options,mode:'deep'},{...storage,saveReport:async(_,r)=>{saved=r}})
  assert.equal(report.ai,true,report.authorError)
  assert.deepEqual(requests,['model','extract','inquire','write','write','write'])
  assert.equal(report.investigation.calls,5)
  assert.equal(saved.layout.moments.length,1)
  assert.ok(saved.layout.figures.some(f=>f.key==='calendar'))
  assert.ok(readLogs().find(l=>l.report===report.id).history.some(line=>line.startsWith('统计 · ')&&line.includes('张图')))
  for(const {result,skill:sent} of writes){
    assert.equal(sent.analyses,undefined)
    assert.deepEqual(result.figures.map(f=>f.key),['months','responses'])
    for(const f of result.figures)assert.deepEqual(Object.keys(f).sort(),['caption','insight','key','kind','title'])
    assert.ok(result.metrics.some(m=>m.label==='单月最多'&&m.value==='6 条'))
    assert.ok(result.metrics.some(m=>m.label==='我在一分钟内接话的比例'))
    assert.doesNotMatch(JSON.stringify(result),/private-|私有名称|第.*天一组|哪段时间聊得最多|连续提及最长|moments/)
  }
  assert.deepEqual(writes.at(-1).result.drafts.map(d=>d.figureKeys),[['months'],['responses']])
  assert.deepEqual(saved.sections.map(d=>d.figureKeys),[['months'],['responses']])
  assert.deepEqual(saved.sections.map(d=>d.paragraphs[0]),['前后隔了20 秒。','前后隔了40 秒。'])
})

test('local reports and rewrites reuse available charts without uploading a series or querying the archive',async t=>{
  const requests=[]
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    assert.equal(url,'/api/research/write')
    const body=JSON.parse(init.body)
    requests.push(body.result)
    const plan=authorPlan(body)
    return Response.json(plan.parse({...article,sections:[{...section,figureKeys:['monthly-typo','months']}]}))
  })
  const report=await runResearch({...options,mode:'local'},storage)
  assert.equal(requests.length,0)
  assert.ok(report.layout.figures.some(f=>f.key==='responses'))
  const rewrite=source=>writePaper(skill,source,start,end,messages.length,new AbortController().signal,noChapters)
  const updated=await rewrite(report)
  assert.equal(updated.layout,report.layout)
  assert.deepEqual(updated.sections[0].figureKeys,['months'])
  assert.deepEqual(requests[0].figures.map(f=>f.key),['months','responses'])
  const {layout,...old}=report
  const upgraded=await rewrite(old)
  assert.ok(upgraded.layout)
  assert.deepEqual(upgraded.sections[0].figureKeys,['months'])
  assert.deepEqual(requests[1].figures.map(f=>f.key),['months'])
  assert.equal(requests.length,2)
  assert.doesNotMatch(JSON.stringify(requests),/哪段时间聊得最多|private-|私有名称/)
})

test('a chapter timeline stays local and cannot accidentally turn into an unrelated statistical plot',async t=>{
  const report=await runResearch({...options,mode:'local'},storage)
  report.layout.moments.push({chapter:0,turns:[{sender:'other',seconds:0},{sender:'self',seconds:43}]})
  let payload
  t.mock.method(globalThis,'fetch',async(_,init)=>{
    payload=JSON.parse(init.body)
    return Response.json(authorPlan(payload).parse({...article,sections:[section]}))
  })
  const result=await writePaper({...skill,analyses:['moments']},report,start,end,messages.length,new AbortController().signal,noChapters)
  assert.equal(payload.result.figures,undefined)
  assert.doesNotMatch(JSON.stringify(payload),/moments|单月最多|哪段时间聊得最多|private-/)
  assert.equal(result.sections[0].figureKeys,undefined)
})
