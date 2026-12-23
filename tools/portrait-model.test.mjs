import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { EventEmitter } from 'node:events'
import { Readable } from 'node:stream'
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'

// Isolate user settings and never send even synthetic chat to a real provider.
const root = await mkdtemp(join(tmpdir(), 'wejourney-portrait-'))
after(async () => {
  if (dirname(root) === tmpdir()) await rm(root, { recursive:true, force:true })
})
for (const folder of ['server','.wejourney']) await mkdir(join(root, folder))
for (const file of ['modelConnection.mjs','portraitModel.mjs'])
  await copyFile(new URL('../server/'+file, import.meta.url), join(root, 'server', file))
await writeFile(join(root, '.wejourney/model-settings.json'), JSON.stringify({ model:'fixture', endpoint:'https://mock.invalid/model' }))
const { portraitModelMiddleware } = await import(pathToFileURL(join(root, 'server/portraitModel.mjs')).href)
function answers(t, ...parts) {
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, 'https://mock.invalid/model')
    calls.push(JSON.parse(init.body).messages)
    const value = parts.shift()
    if (value instanceof Response) return value
    return Response.json({ choices:[{ message:{ content:typeof value === 'string' ? value : JSON.stringify(value) } }] })
  })
  return calls
}
async function post(body, options={}) {
  const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), {
    url:'/api/portraits/extract', method:'POST', headers:{ 'content-type':'application/json', host:'localhost' }, ...options,
  })
  const res = Object.assign(new EventEmitter(), {
    writeHead(status) { this.status = status }, setHeader() {}, end(data) { this.data = JSON.parse(data) },
  })
  await portraitModelMiddleware(req, res, () => { res.status = -1 })
  return { code:res.status, ...res.data }
}
const messages = ['我是男生。', '我是女生呀', '毕业去摆摊吧，手机号13812345678', '程序员炒饭，微信 wxid_private'].map((text,i) => ({
  id:'local-chat-id-'+i, sender:i%2 ? 'other' : 'self', at:'2026-12-04T11:31:1'+i, text,
  senderName:'privateName', contactId:'privateContact', avatar:'file:///private.png',
}))
const source = { messages, context:'去年讨论的事 https://example.com/secret', recordId:'record-private' }
const joke = { kind:'joke', title:'程序员炒饭', description:'毕业后开炒饭摊的玩笑。', status:'happened', subject:'both', evidenceIds:[4,3] }
const fact = { kind:'fact', title:'性别自述', description:'好友自述为女性。', status:'ongoing', subject:'other', evidenceIds:[2], gender:'女' }

test('portrait extraction maps chronological evidence back to private IDs and returns only the documented fields', async t => {
  const calls = answers(t, '\x60\x60\x60json\n'+JSON.stringify({ memories:[{ ...joke, eventId:'extra' },joke,fact] })+'\n\x60\x60\x60')
  const result = await post({ ...source, messages:[...messages].reverse() })
  assert.equal(result.code, 200)
  assert.equal(result.memories.length, 2)
  assert.deepEqual(result.memories[0], { ...joke, status:'joke', evidenceIds:[messages[2].id,messages[3].id] })
  assert.deepEqual(result.memories[1].evidenceIds,[messages[1].id])
  assert.equal(result.memories[1].gender,'女')
  assert.doesNotMatch(calls[0][1].content, /private|local-chat|13812345678|example\.com|wxid_|file:\/\//)
  const payload = JSON.parse(calls[0][1].content)
  assert.deepEqual(payload.messages[0],{ id:1, at:messages[0].at, sender:'self', text:messages[0].text })
  assert.match(payload.context,/去年讨论/)
})

test('gender facts need explicit, consistent self-reports attributable to the correct speaker', async t => {
  const invalid = [ '我是女生？','我是女生，开玩笑的','我是女生才怪','她说我是女生','如果我是女生','你是女生','我是女生，剧本里的','我是女生，哈哈' ]
  const calls = answers(t,...Array.from({length:invalid.length+2},()=>({ memories:[fact] })), { memories:[
    { ...fact,subject:'both' }, { ...fact,gender:'男' }, { ...fact,evidenceIds:[1] },
    { ...fact,gender:undefined }, { ...fact,kind:'impression',evidenceIds:[1,2] }, joke,
  ] })
  for (const text of invalid) {
    const rows = [messages[0],{ ...messages[1], text }]
    assert.deepEqual((await post({messages:rows})).memories,[])
  }
  assert.deepEqual((await post({messages:[...messages,{...messages[3],id:'extra',text:'我是男生'}]})).memories,[])
  assert.deepEqual((await post({messages:[messages[0],{...messages[1],sender:'self'}]})).memories,[])
  assert.deepEqual((await post(source)).memories.map(m=>m.title),['程序员炒饭'])
  assert.equal(calls.length,invalid.length+3)
})

test('portrait batches fail closed on missing, duplicate and invented citations or unsafe markup', async t => {
  const invalid = [ {...joke,evidenceIds:[]}, {...joke,evidenceIds:[1,1]}, {...joke,evidenceIds:[5]}, {...joke,evidenceIds:['private-key']},
    {...joke,status:'yes'}, {...joke,title:'<script>test()</script>'} ]
  answers(t, ...invalid.map(memory=>({memories:[memory]})),{memories:[]})
  for (const item of invalid) {
    const result=await post(source)
    assert.equal(result.code,502,item.title)
    assert.equal(result.memories,undefined)
  }
  assert.deepEqual(await post(source),{code:200,memories:[]})
})

test('rejects invalid batches before calling the provider and does not disclose upstream errors', async t => {
  const calls = answers(t,new Response('private provider error',{status:429}), 'not JSON')
  assert.equal((await post(source,{headers:{host:'localhost',origin:'https://example.org'}})).code,403)
  assert.equal((await post(source,{method:'GET'})).code,405)
  assert.equal((await post(source,{url:'/api/research/create'})).code,-1)
  assert.equal((await post({messages:[messages[0],messages[0]]})).code,400)
  assert.equal((await post({messages:[{...messages[0],at:'2026-02-29T13:12:03'}]})).code,400)
  assert.equal((await post({messages:[{...messages[0],text:'长'.repeat(12001)}]})).code,413)
  assert.equal(calls.length,0)
  const result = await post(source)
  assert.equal(result.code,429)
  assert.doesNotMatch(result.error,/private|mock\.invalid/)
  assert.equal((await post(source)).code,502)
})
