import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createServer } from 'vite'

const vite = await createServer({configFile:false, server:{middlewareMode:true,hmr:false,watch:null}, optimizeDeps:{noDiscovery:true}})
after(() => vite.close())
const {writingHints,sceneContext}=await vite.ssrLoadModule('/src/domain/portrait/recall.ts')
const {createStoryVisualJob}=await vite.ssrLoadModule('/src/domain/storyVisualJobs.ts')
const base='我/self：性别男，工程师，寸头。好友/other：性别男，老师，短发。'
const plain='我/self：性别男。好友/other：性别男。'
const memory=(title,description,changes={})=>({
  id:'private-memory-id',subject:'other',kind:'fact',source:'model',status:'ongoing',
  title,description,first:'2023-02-01',last:'2023-02-01',evidenceIds:['private-message-id'],
  locked:false,forWriting:true,forImage:true,...changes,
})
const chapter=(id,title,date,text='再说一次吧')=>({
  id,title,accent:'none',accentText:'',accentAfter:0,entries:[{id:'private-entry-id',date,text,sourceId:'private-message-id'}],
})
const hair=(style,day,patch={})=>memory('当时的发型',style,{source:'local',first:day,last:day,...patch})
const first=chapter('trip','那份青岛攻略','2024-03-16','去年暑假的青旅还在吗？')
const second=chapter('stall','那个小摊','2026-05-01','程序员炒饭，开业了没？')
const trip=memory('青岛旅行','海边的青旅始终没订下来。',{kind:'plan',subject:'both',status:'unknown'})
const cooking=memory('程序员炒饭','想象中会自动颠锅的摊位。',{kind:'joke',subject:'both',status:'joke'})

test('writing receives the same role assignment as artwork without late occupation details',()=>{
  const [roles]=writingHints([],[],'2023-01-01',base)
  assert.equal(roles.locked,true)
  assert.match(roles.description,/self.*性别男.*other.*性别男/)
  assert.doesNotMatch(roles.description,/工程师|老师|短发|寸头/)
})

test('old scenes use the earliest chapter date, ignoring later updates and current appearance in the generic profile',()=>{
  const records=[
    hair('长发','2023-07-03'), hair('短发','2025-01-25'),
    memory('身份与学业','大学生',{subject:'self',source:'local'}),
    memory('身份与学业','工程师',{subject:'self',source:'local',first:'2026-01-11',last:'2026-01-11'}),
    memory('青岛旅行','跨年才确认已买票',{kind:'plan',first:'2023-05-02',last:'2025-05-02'}),
  ]
  const multi={...first,entries:[...second.entries,...first.entries]}
  assert.equal(sceneContext(base,records,multi),'我/self：性别男，大学生。好友/other：性别男，长发。')
  assert.equal(sceneContext(base,records,second),'我/self：性别男，工程师。好友/other：性别男，短发。')
  assert.equal(sceneContext(base,records,{...first,entries:[]}),plain)
  assert.equal(sceneContext(base,[],first),plain)
  const hiddenLatest=[hair('长发','2023-07-03'),hair('短发','2025-01-25',{forImage:false})]
  assert.equal(sceneContext(base,hiddenLatest,first),'我/self：性别男。好友/other：性别男，长发。')
  assert.equal(sceneContext(base,hiddenLatest,second),plain,'hiding the newest appearance cannot reactivate an older one')
  const history=writingHints(records,[],'2024-03-16')
  assert.deepEqual(history.map(m=>m.description),['长发','大学生'])
  assert.doesNotMatch(JSON.stringify(history),/工程师|短发|买票/)
})

test('per-use flags, casting and locked attributes take precedence over model notes',()=>{
  const records=[
    memory('身份与学业','研究生',{subject:'self',locked:true,source:'manual'}),
    memory('身份与学业','投行职员',{subject:'self',last:'2023-08-08'}),
    memory('好友自述性别','女生',{gender:'女',locked:true}),
    memory('手记专用','图书馆借书',{forImage:false}),
    memory('插图专用','蓝框眼镜',{forWriting:false}),
    memory('不采用','双重删除',{forWriting:false,forImage:false}),
    hair('旧发型','2023-01-11'),hair('已过时的发型','2023-12-02',{status:'past'}),
    {...trip,status:'cancelled',last:'2024-01-01'},trip,
  ]
  const context=sceneContext(base,records,first)
  assert.ok(context.startsWith(plain))
  assert.match(context,/研究生/)
  assert.match(context,/蓝框眼镜/)
  assert.doesNotMatch(context,/女生|投行职员|图书馆借书|双重删除|旧发型|已过时的发型|青岛旅行/)
  const hints=JSON.stringify(writingHints(records,[],'2024-03-16'))
  assert.match(hints,/图书馆借书/)
  assert.match(hints,/cancelled/)
  assert.doesNotMatch(hints,/女生|蓝框眼镜|双重删除|private-message-id|private-memory-id/)
})

test('only topical notes reach their chapter, with jokes and unconfirmed plans still distinguished',()=>{
  const records=[trip,cooking,memory('安排','没有下文的篮球赛',{kind:'event',locked:true})]
  const one=sceneContext(base,records,first)
  const two=sceneContext(base,records,second)
  assert.match(one,/未确认.*海边的青旅/)
  assert.doesNotMatch(one,/炒饭|篮球赛/)
  assert.match(two,/玩笑.*自动颠锅/)
  assert.doesNotMatch(two,/青旅|篮球赛/)
  assert.match(sceneContext(base,records,{...second,title:'夜市',entries:[{date:'2024-01-01',text:'夜市'}],accentText:'炒饭'}),/自动颠锅/)
})

test('writing snapshots keep locked and relevant notes when there are more than 200 records, without mutating the archive',()=>{
  const records=Array.from({length:205},(_,i)=>memory('普通记录'+i,'生活片段',{kind:'event'}))
  records.push(trip,memory('很早的补记','暂时未开业',{kind:'joke',locked:true,first:'',last:''}))
  const before=structuredClone(records)
  const hints=writingHints(records,[{text:'青岛旅行，海边的青旅'}],'2026-01-01')
  assert.equal(hints.length,200)
  assert.ok(hints.some(m=>m.title==='青岛旅行'))
  assert.ok(hints.some(m=>m.title==='很早的补记'&&m.locked))
  assert.deepEqual(Object.keys(hints[0]).sort(),['description','first','kind','last','locked','status','subject','title'])
  assert.deepEqual(records,before)
})

test('contact handles, URLs, phone numbers, IDs and email cannot leak from portraits into either model projection',()=>{
  const records=[memory('wxid_example_12','电话 +86 13123456789 邮件 before@demo.invalid 网址 https://demo.invalid/path 证件 90000020000101001X'),
    hair('长发 wxid_local_identifier','2023-02-01')]
  const exposure=/wxid_|13123456789|before@|demo\.invalid|90000020000101001X|private-message-id|private-memory-id/i
  for(const projection of [sceneContext(base,records,first),JSON.stringify(writingHints(records,[],'2024-03-16'))]) {
    assert.doesNotMatch(projection,exposure)
    assert.match(projection,/长发/)
  }
})

test('bulk uploads preserve per-chapter ordering and separate contexts, with backwards-compatible shared context',async t=>{
  const calls=[]
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    assert.equal(url,'/api/journal/visual-jobs')
    assert.equal(init.method,'POST')
    calls.push(JSON.parse(init.body))
    return Response.json({id:'mock-job',status:'queued'})
  })
  const sections=[second,first]
  const contexts=sections.map(s=>sceneContext(base,[cooking,trip],s))
  const {signal}=new AbortController()
  const result=await createStoryVisualJob('friend','书名','手绘',sections,signal,'',true,contexts)
  assert.equal(result.id,'mock-job')
  assert.equal(calls[0].force,true)
  assert.equal(calls[0].characterContext,'')
  assert.deepEqual(calls[0].sections.map(s=>[s.id,s.characterContext]),[['stall',contexts[0]],['trip',contexts[1]]])
  assert.match(calls[0].sections[0].characterContext,/自动颠锅/)
  assert.doesNotMatch(calls[0].sections[1].characterContext,/自动颠锅/)
  assert.doesNotMatch(JSON.stringify(calls[0]),/private-message-id|private-memory-id|private-entry-id/)
  await createStoryVisualJob('friend','书名','手绘',sections,signal,plain)
  assert.equal(calls[1].characterContext,plain)
  assert.ok(calls[1].sections.every(s=>!Object.hasOwn(s,'characterContext')))
  assert.equal(calls[1].force,false)
})
