import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createServer } from 'vite'

const server=await createServer({configFile:false,server:{middlewareMode:true,hmr:false,watch:null},optimizeDeps:{noDiscovery:true}})
after(()=>server.close())
const {portraitProfile,portraitPlan,characterReference,requestPortraitImage,saveCharacterArt}=await server.ssrLoadModule('/src/domain/portrait/characterArt.ts')
const {portraitKey}=await server.ssrLoadModule('/src/domain/portrait/storage.ts')
const person='我/self：性别男，老师。好友/other：性别女。'
const record=(id,title,description,changes={})=>({id,title,description,kind:'fact',source:'manual',forImage:true,forWriting:true,
  locked:false,subject:'other',status:'ongoing',first:'2025-01-25',last:'2025-01-25',evidenceIds:['secret-message'],...changes})
const hair=record('hair','发型','栗色短发')
const interest=record('music','喜好','常常练习大提琴',{kind:'interest',forWriting:false})
const old={...hair,last:'2024-05-21',first:'2024-05-21',id:'old',description:'旧头发'}
const rows=[
  hair,interest,old,record('a','保密','不用于生图',{forImage:false}),record('b','我的眼镜','蓝色镜架',{subject:'self'}),
  record('c','我们的约定','共同旅行',{subject:'both'}),record('d','玩笑','不是本人',{kind:'joke',status:'joke'}),
  record('e','晚饭','不确定的事',{status:'unknown'}),record('f','男生','过去的称谓',{gender:'男'}),
  record('g','曾经','旧的兴趣',{kind:'interest',status:'past'}),
  record('h','取消','取消的经历',{status:'cancelled'}),
  record('i','不要这条','不想用来生成'),
]
const profile=portraitProfile(rows,person,'虚构朋友')
const plan=portraitPlan(profile,new Set(['hair','music']),'comic','虚构朋友在窗边 wxid_hidden 13800000000','虚构朋友')
const story=date=>({entries:[{date}]})
const image='data:image/png;base64,AAAA'
const art={...plan,owner:portraitKey('1',true),image,forJournal:true}

test('a comic uses only selected friend details and never transmits the private model, contact identifiers or blocked material',async t=>{
  assert.deepEqual(profile.features.map(f=>f.id).sort(),['hair','i','music'])
  assert.match(plan.prompt,/栗色短发/)
  assert.match(plan.prompt,/大提琴/)
  assert.match(plan.prompt,/性别为女/)
  assert.doesNotMatch(plan.prompt,/虚构朋友|wxid_hidden|13800000000|旧头发|蓝色镜架|秘密|老师|不想用来生成|secret-message|过去的称谓|旧的兴趣|共同旅行/)
  const request=[]
  t.mock.method(globalThis,'fetch',async(path,init)=>{
    assert.equal(path,'/api/images/generate')
    request.push(JSON.parse(init.body))
    return Response.json({image})
  })
  assert.equal(await requestPortraitImage(plan.prompt,new AbortController().signal),image)
  assert.deepEqual(request,[{size:'1024x1024',prompt:plan.prompt,purpose:'portrait'}])
})
test('reference is opt-in, date-aware and invalidated when an approved detail disappears, changes or loses permission',()=>{
  assert.equal(characterReference(art,rows,person,story('2025-01-25')),image)
  const later=story('2026-01-01')
  assert.equal(characterReference({...art,forJournal:false},rows,person,later),undefined)
  assert.equal(characterReference(art,rows,person,story('2024-12-31')),undefined)
  assert.equal(characterReference(art,rows,person,story('')),undefined)
  assert.equal(characterReference(art,rows,'我/self：性别男。好友/other：性别男。',later),undefined)
  for(const changes of [{description:'直发'},{forImage:false},{status:'past'},{subject:'self'}]){
    assert.equal(characterReference(art,[{...hair,...changes},interest],person,later),undefined)
  }
  assert.equal(characterReference(art,[interest],person,later),undefined)
  assert.equal(characterReference(art,[hair,interest,{...hair,id:'update',description:'长发',last:'2025-10-02'}],person,later),undefined)
  assert.equal(characterReference(art,[hair,interest,{...hair,id:'update',description:'长发',last:'2025-10-02'}],person,story('2025-03-01')),image)
  assert.equal(characterReference(art,[{...hair,forWriting:false},interest],person,later),image)
})
test('character art cannot move between demo and archive or between contacts',async()=>{
  await assert.rejects(saveCharacterArt('1',false,art),/不匹配/)
  await assert.rejects(saveCharacterArt('2',true,art),/不匹配/)
})
test('portrait prompts remain below the image API limit and avoid assigning a gender to an unknown character',()=>{
  const many=Array.from({length:100},(_,i)=>record('item'+i,'标题'+i,'甲'.repeat(600)))
  const brief=portraitProfile(many,'','')
  const options=portraitPlan(brief,new Set(many.map(m=>m.id)),'wash','乙'.repeat(500),'')
  assert.match(options.prompt,/性别中性/)
  assert.ok(options.prompt.length<=2000)
  assert.equal(options.sources.length,8)
})

