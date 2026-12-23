import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createServer } from 'vite'

const vite = await createServer({ configFile:false, server:{ middlewareMode:true, hmr:false, watch:null },
  optimizeDeps:{ noDiscovery:true } })
after(() => vite.close())
const { blankMemory, emptyBook, forgetMemory, localMemories, makeBatches, materialize, mergeAnalysis,
  normalizeBatch, saveMemory, splitRows, toPayload, validMemory } = await vite.ssrLoadModule('/src/domain/portrait/memory.ts')
const { portraitKey } = await vite.ssrLoadModule('/src/domain/portrait/storage.ts')

function chat(index, text = '明天出门？', extra = {}) {
  return { id:'private-id-'+index, contactId:'private-contact', sender:index%2 ? 'other' : 'self',
    at:new Date(Date.UTC(2025,0,1)+index*86400000).toISOString().slice(0,19), text, ...extra }
}
function memory(extra = {}) {
  return { ...blankMemory(), title:'青岛之行', description:'想去一趟青岛。', kind:'plan', subject:'both', status:'unknown',
    evidenceIds:['msg1'], source:'model', locked:false, first:'2025-03-01', last:'2025-03-01', ...extra }
}

test('portrait windows cover every target once, carry short context and exclude system and media-only messages', () => {
  const messages = Array.from({length:825}, (_,i) => chat(i, i===2?'👍':i===3?'好':'商量暑假出行'))
  const pieces = splitRows([...messages,chat(900,'[系统消息]好友通过了验证'),chat(901,'[语音]'),chat(902,' '),chat(903,'[图片]')])
  assert.deepEqual(pieces.map(row=>row.id), messages.map(row=>row.id))
  const batches = makeBatches(pieces)
  assert.ok(batches.length>1)
  assert.deepEqual(batches.flatMap(batch=>batch.targets),pieces)
  assert.ok(batches.every(batch=>batch.targets.length<=260 && batch.targets.reduce((n,row)=>n+row.text.length,0)<=16000))
  assert.deepEqual(batches[1].rows.slice(0,3),batches[0].targets.slice(-3))
  assert.equal(batches.at(-1).targets.at(-1).id,messages.at(-1).id)
  const payload = toPayload(batches[0])
  assert.deepEqual(Object.keys(payload[0]).sort(),['at','id','sender','text'])
  assert.doesNotMatch(JSON.stringify(payload),/private-contact|private-id/)
})

test('unchanged imports need no follow-up, changed and inserted messages remain targets without holes', () => {
  const messages = [chat(0),chat(2),chat(4),chat(6)]
  const done = new Set(splitRows(messages).map(piece=>piece.key))
  assert.deepEqual(makeBatches(splitRows(structuredClone(messages)),done),[])
  const next = [chat(0),chat(1),chat(2),chat(4,'改到周六再去'),chat(6),chat(7)]
  const batches = makeBatches(splitRows(next),done)
  assert.deepEqual(batches.flatMap(b=>b.targets.map(row=>row.id)),[1,4,7].map(i=>chat(i).id))
  assert.ok(batches.every(batch=>batch.targets.every(row=>!done.has(row.key))))
  assert.deepEqual(makeBatches(splitRows(next),new Set([...done,...batches.flatMap(b=>b.targets.map(r=>r.key))])),[])
})

test('very long messages keep every code point, link every piece to the original and resume by piece', () => {
  const original = chat(0,'字'.repeat(11499)+'🌊'+'旧'.repeat(18000)+'🌅最后一句')
  const pieces = splitRows([original])
  assert.ok(pieces.length>=3)
  assert.equal(pieces.map(p=>p.text).join(''), original.text)
  assert.ok(pieces.every(p=>p.id===original.id && p.text.length<=12000 && !/[\uD800-\uDFFF]/u.test(p.text)))
  assert.equal(new Set(pieces.map(p=>p.key)).size,pieces.length)
  const batches = makeBatches(pieces,new Set([pieces[0].key]))
  assert.deepEqual(batches.flatMap(b=>b.targets),pieces.slice(1))
  for (const b of batches) {
    assert.ok(b.targets.reduce((n,row)=>n+row.text.length,0)<=16000)
    const [result] = normalizeBatch(b,[memory({evidenceIds:b.targets.map(row=>row.key)})])
    assert.deepEqual(result.evidenceIds,[original.id])
  }
})

test('only target-backed memories are accepted, dated and linked from this batch, never from model metadata', () => {
  const pieces = splitRows([chat(0),chat(1),chat(2)])
  const [batch] = makeBatches(pieces,new Set([pieces[0].key]))
  assert.deepEqual(normalizeBatch(batch,[memory({evidenceIds:[pieces[0].key]})]),[])
  for (const ids of [[],['invented'],[pieces[1].key,chat(1).id],[pieces[1].key,1]]) {
    assert.throws(()=>normalizeBatch(batch,[memory({evidenceIds:ids})]),/依据|原话/)
  }
  assert.throws(()=>normalizeBatch(batch,null))
  const [result] = normalizeBatch(batch,[memory({id:'forged',source:'manual',locked:true,kind:'impression',
    forImage:true,first:'1901-02-03',last:'2099-02-03',evidenceIds:[pieces[2].key,pieces[0].key]})])
  assert.deepEqual(new Set(result.evidenceIds),new Set([chat(0).id,chat(2).id]))
  assert.equal(result.first,'2025-01-01')
  assert.equal(result.last,'2025-01-03')
  assert.notEqual(result.id,'forged')
  assert.equal(result.source,'model')
  assert.equal(result.locked,false)
  assert.equal(result.forImage,false)
  const badGender = memory({kind:'fact',subject:'other',gender:'男',evidenceIds:[pieces[2].key]})
  assert.ok(normalizeBatch(batch,[badGender]).every(item=>item.gender===undefined))
  assert.equal(validMemory(memory({source:'manual',gender:'女'})).gender,undefined)
  assert.throws(()=>validMemory(memory({first:'2025-02-29'})))
  assert.throws(()=>validMemory(memory({first:'2026-01-02',last:'2026-01-01'})))
})

test('merged observations preserve original ID and visibility, distinguish plans, real events, dates and people', () => {
  const previous = memory({forWriting:false,forImage:false})
  const recent = memory({first:'2026-03-01',last:'2026-03-01',evidenceIds:['msg2']})
  const merged = mergeAnalysis({records:[previous],hidden:[]},[recent,structuredClone(recent)])
  assert.equal(merged.records.length,1)
  assert.deepEqual(merged.records[0],{...previous,last:recent.last,evidenceIds:['msg1','msg2']})
  assert.deepEqual(previous.evidenceIds,['msg1'])
  const variants = [memory({status:'cancelled'}),memory({subject:'other'}),
    memory({kind:'event',status:'happened'}),memory({...recent,kind:'event',status:'happened'})]
  assert.equal(mergeAnalysis(merged,variants).records.length,5)
})

test('manual corrections and locked memories survive repeated analysis, reimport and local materialization', () => {
  const original = memory()
  const active = saveMemory(emptyBook(),original)
  const locked = saveMemory(active,{...original,locked:true})
  assert.deepEqual(mergeAnalysis(locked,[memory({description:'替换已确认的内容'})]),locked)
  const manual = {...original,source:'manual',locked:true,title:'改到毕业再出发',description:'后来改到毕业再去。'}
  const corrected = saveMemory(active,manual,original)
  const incoming = memory()
  assert.deepEqual(mergeAnalysis(corrected,[incoming]).records,[manual])
  assert.deepEqual(materialize(corrected,[{...incoming,source:'local'}]),[manual])
  const erased = forgetMemory(corrected,manual)
  assert.deepEqual(mergeAnalysis(erased,[incoming,{...manual,id:'regenerated-id',source:'model'}]).records,[])
  assert.deepEqual(materialize(erased,[{...incoming,source:'local'}]),[])
})

test('deleted local facts stay hidden on reload and demo examples are fenced by both demo mode and contact', () => {
  const personal = [chat(0,'[图片]'),chat(1,'我现在是程序员'),chat(3,'我是程序员'),chat(5,'我是女生，开玩笑的')]
  const facts = localMemories(personal,false)
  const role = facts.find(m=>m.description==='程序员')
  assert.equal(role.subject,'other')
  assert.deepEqual(role.evidenceIds,[chat(1).id,chat(3).id])
  const opening = facts.find(m=>m.kind==='event')
  assert.equal(opening.forWriting,false)
  assert.equal(opening.forImage,false)
  assert.deepEqual(opening.evidenceIds,[chat(1).id])
  const removed = forgetMemory(emptyBook(),role)
  assert.ok(!materialize(removed,localMemories(structuredClone(personal),false)).some(m=>m.id===role.id))
  const sample = chat(1,'准备好了吗',{contactId:'ayuan',id:'ayuan-42',at:'2025-03-12T21:10:10'})
  const trip = (row,demo) => localMemories([row],demo).some(m=>m.title.includes('青岛'))
  assert.equal(trip(sample,true),true)
  assert.equal(trip(sample,false),false)
  assert.equal(trip({...sample,contactId:'unrelated'},true),false)
  assert.equal(trip({...sample,id:'real-id'},true),false)
})

test('deleting one fact keeps a different statement under the same heading and separate storage owners', () => {
  const rows = [chat(1,'我是大学生'),chat(3,'我现在是程序员')]
  const facts = localMemories(rows,false).filter(m=>m.kind==='fact')
  assert.equal(facts.length,2)
  assert.equal(facts[0].title,facts[1].title)
  const hidden = forgetMemory(emptyBook(),facts[0])
  assert.deepEqual(materialize(hidden,structuredClone(facts)).map(m=>m.description),['程序员'])
  assert.equal(portraitKey('ayuan',true),portraitKey('ayuan',true))
  assert.equal(new Set(['ayuan','archive:ayuan','demo:ayuan','[]'].flatMap(id=>
    [portraitKey(id,true),portraitKey(id,false)] )).size,8)
})
