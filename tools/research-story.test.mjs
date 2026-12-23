import {test,after} from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'vite'
import {renderToStaticMarkup} from 'react-dom/server'
const vite=await createServer({configFile:false,server:{middlewareMode:true,hmr:false,watch:null},optimizeDeps:{noDiscovery:true}})
after(()=>vite.close())
const load=name=>vite.ssrLoadModule('/src/domain/research/'+name+'.ts')
const {effectiveSkill,blankSkill,serializeSkill,importSkill,checkSkill}=await load('skills')
const {buildStudy}=await load('events')
const {writingObservations,storyMaterials}=await load('materials')
const {catalog}=await load('literature')
const {runResearch,writePaper}=await load('runner')
const {makeBlocks}=await vite.ssrLoadModule('/src/features/research/Paper.tsx')
const {readAll,planReading}=await load('reading')
const skill=effectiveSkill({...blankSkill('舍友像不像树懒？'),name:'舍友和树懒',anchor:'树懒',background:'把慢动作当作玩笑。',intent:'behavior',
  narrative:'从等电梯写起。',dimensions:[{name:'出发慢',rule:'说马上出发后明确仍在家'},{name:'临时改主意',rule:'临出发改变计划'},{name:'慢慢吃',rule:'本人明确表示饭吃得慢'}]})
const rows=['出门了吗','我穿鞋了','你还在家吗','先把鞋脱了，我打算再睡会','今天难得你先来','我等了你好久','我也改主意了','我还没走','我来啦','你先去，我打算在家看书']
  .map((text,i)=>({id:'private-'+i,text,sender:i%2?'other':'self',contactId:'private-contact',at:'2026-01-0'+(1+Math.floor(i/4))+'T10:0'+(i%4)+':00'}))
const tag=(i,dim,subject,stance='support',ids=[i])=>({id:rows[i].id,label:skill.dimensions[dim].name,sourceIds:ids.map(j=>rows[j].id),reason:'这是一个测试例子',subject,stance})
const observations=[tag(3,0,'临行折返','support',[3,2,0,1]),tag(3,1,'临行折返'),tag(5,0,'提前等人','counter',[4,5]),tag(6,0,'对方以外的说话人'),tag(7,0,'第二次未走'),tag(9,1,'在家读书')]
function study(observed=observations){
  return {...buildStudy(skill,rows,observed,{total:10,readable:10,reviewed:10,batches:1,keywordHits:0}),references:catalog(skill),skill,reviewed:true,ai:true,mode:'paper',contactName:'室友',start:'2026-01-01',end:'2026-01-03'}
}
test('a public comparison is portable and is never analysed as a nickname or a keyword count',async()=>{
  assert.equal(skill.focus,'other')
  assert.equal(skill.style,'parody')
  const portable=importSkill(serializeSkill(skill))
  for(const key of ['anchor','style','background','narrative','intent','dimensions'])assert.deepEqual(portable[key],skill[key])
  assert.throws(()=>checkSkill({...skill,anchor:''}))
  assert.throws(()=>checkSkill({...skill,style:'untrusted'}))
  assert.throws(()=>checkSkill({...skill,background:'<script>alert()</script>'}))
  assert.ok(catalog(skill).every(r=>!r.title.includes('lexical')))
  await assert.rejects(runResearch({skill,messages:rows,mode:'local',demo:true,contact:{kind:'private',id:'private-contact'},start:'2026-01-01',end:'2026-01-03'}),/行为类比/)
})
test('two distinct features in the same story count as one, with counterexamples separate and missing features visible',()=>{
  const result=study()
  assert.equal(result.coverage.accepted,4)
  assert.equal(result.coverage.merged,3)
  assert.equal(result.coverage.rejected,1)
  assert.equal(result.caseStudy,false)
  assert.equal(result.events.length,5)
  assert.deepEqual(result.table.rows.find(row=>row[0]==='出发慢'),['出发慢','2','1','2'])
  assert.deepEqual(result.table.rows.find(row=>row[0]==='慢慢吃'),['慢慢吃','0','0','0'])
  assert.equal(result.charts[1].series[0].values.reduce((a,b)=>a+b,0),3)
  const brief=writingObservations(result)
  assert.equal(brief.filter(o=>o.context?.some(t=>t.text===rows[3].text)).length,1)
  assert.equal(brief.some(o=>o.stance==='counter'),true)
  assert.deepEqual(brief.find(o=>o.context?.length===4).context.map(t=>t.text),rows.slice(0,4).map(r=>r.text))
  assert.doesNotMatch(JSON.stringify(brief),/private-/)
  const personal=makeBlocks(result,()=>{},()=>{}).map(s=>renderToStaticMarkup(s.content)).join('')
  assert.match(personal,/原始研究材料/)
  assert.match(personal,/出门了吗/)
  assert.match(personal,/查看「出发慢」的反例/)
  const empty=study([])
  assert.ok(empty.caseStudy && !empty.charts.length)
  assert.match(empty.conclusion,/还看不出.*树懒/)
})
test('bounded writing context has no unrelated turns or identifiers and preserves representatives and contrasts',async t=>{
  const items=Array.from({length:240},(_,i)=>({...rows[0],text:'长'.repeat(230),id:'private-'+i}))
  const events=items.map((m,i)=>({...m,sourceIds:[m.id],label:i===239?'最后一个反例':'观察',stance:i===239?'counter':'support',subject:'散步',reason:'示例'}))
  const result={...study(),events,materials:storyMaterials(items,events)}
  const brief=writingObservations(result)
  assert.equal(brief.length,80)
  assert.equal(brief.filter(o=>o.context).length,12)
  assert.ok(brief.some(o=>o.stance==='counter'))
  assert.ok(brief.every(o=>!o.context||(o.context.length===1&&o.context[0].text.length<=220)))
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    const data=JSON.parse(init.body)
    assert.equal(data.result.editorial,true)
    assert.doesNotMatch(JSON.stringify(data.result.observations),/private-/)
    return Response.json({title:'标题',sections:[{heading:'小标题',paragraphs:['正文']}],conclusion:'结论',abstract:'摘要',edited:true})
  })
  const prose=await writePaper(skill,result,result.start,result.end,240,new AbortController().signal)
  assert.equal(prose.edited,true)
})
test('a new voice can reuse the same reading, a change in the character brief cannot',async()=>{
  const store=new Map()
  const cache={get:async key=>store.get(key),save:async(key,v)=>store.set(key,v)}
  let calls=0
  const run=async fields=>readAll(planReading(rows,skill),{...skill,...fields},{model:'example'},new AbortController().signal,async batch=>{calls++;return {checked:batch.targetIds.length,events:[]}},cache,()=>{})
  await run({})
  assert.equal((await run({style:'warm',narrative:'另一个写法'})).cached,1)
  await run({background:'只看慢慢吃饭'})
  assert.equal(calls,2)
})
