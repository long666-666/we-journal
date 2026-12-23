import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { Readable } from 'node:stream'
import { copyFile, mkdir, mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { pathToFileURL } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as delay } from 'node:timers/promises'
import { journalPortraits, readPortraitMemories } from '../server/journalPortraits.mjs'

const root = await mkdtemp(join(tmpdir(), 'wejourney-journal-portrait-'))
const server = join(root, 'server')
const data = join(root, '.wejourney')
await Promise.all([mkdir(server), mkdir(data)])
for (const name of ['generationSettings', 'modelConnection', 'journalModel', 'journalPortraits', 'journalJobs']) {
  await copyFile(new URL('../server/' + name + '.mjs', import.meta.url), join(server, name + '.mjs'))
}
process.env.WEJOURNEY_JOURNAL_JOBS_DB = join(data, 'jobs.sqlite')
const settings = { endpoint:'https://fixture.invalid/model', model:'text' }
await writeFile(join(data, 'model-settings.json'), JSON.stringify(settings))
const { journalJobsMiddleware } = await import(pathToFileURL(join(server, 'journalJobs.mjs')).href)
const { journalModelMiddleware, runJournalJob } = await import(pathToFileURL(join(server, 'journalModel.mjs')).href)
after(async () => {
  if (dirname(root) === tmpdir()) await rm(root, {recursive:true, force:true, maxRetries:2})
})

const contact = { id:'friend', name:'好友' }
const travel = { kind:'plan', subject:'both', title:'青岛旅行', description:'那份旧攻略是为青岛旅行准备的。',
  status:'unknown', first:'2023-01-02', last:'2023-01-02', locked:false }
const joke = { ...travel, kind:'joke', title:'程序员炒饭', description:'炒饭是室友创业的玩笑。', status:'joke', last:'2025-01-01' }
const future = { ...travel, kind:'fact', title:'毕业', description:'未来才会发生的事', last:'2028-05-01' }
const rows = [
  { id:'raw-source-a', sender:'self', at:'2024-03-01T11:00:00', text:'把旧攻略再发我一次' },
  { id:'raw-source-b', sender:'other', at:'2026-01-01T11:00:00', text:'程序员炒饭，来一份' },
]
const endpoint = '/api/journal/jobs'

async function call(url, body, expected=200) {
  const req = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : [])
  Object.assign(req, { url, method:body ? url.endsWith('/messages') ? 'PUT' : 'POST' : 'GET',
    headers:{ host:'localhost', 'content-type':'application/json' } })
  const res = Object.assign(new EventEmitter(), {
    writeHead(code) { this.status = code }, end(value) { this.value = JSON.parse(value) },
  })
  const handle = url.startsWith(endpoint) ? journalJobsMiddleware : journalModelMiddleware
  await handle(req, res, () => assert.fail('unexpected route'))
  assert.equal(res.status, expected, JSON.stringify(res.value).slice(0,250))
  return res.value
}

async function wait(id, status) {
  const stop = Date.now()+3000
  let job
  do {
    job=await call(endpoint+'/'+id)
    if (job.status===status) return job
    await delay(10)
  } while (Date.now()<stop)
  assert.fail('expected '+status+' but got '+job.status+' '+job.error)
}

function spyProvider(t, failDraft=false) {
  const calls=[]
  t.mock.method(globalThis, 'fetch', async (url,init) => {
    assert.equal(url,settings.endpoint)
    const [system, user] = JSON.parse(init.body).messages
    const payload = JSON.parse(user.content)
    const phase = payload.messages ? 'select' : payload.contact ? 'draft' : 'merge'
    calls.push({ phase, system:system.content, payload })
    if (phase==='draft' && failDraft) {
      failDraft=false
      return new Response('unavailable',{status:401})
    }
    const story = (source,title) => ({title,category:'plan',status:'discussed',summary:title, sources:[source]})
    const result = phase==='select' ? {moments:[story(payload.messages[0].source, payload.messages[0].text.slice(0,8))]}
      : phase==='merge' ? {moments:payload.moments.map(item=>story(item.evidence[0].source,item.title))}
      : {title:'回忆',coverTitle:'回忆',coverCaption:'',sections:payload.moments.map(m=>({event:m.event,title:m.title,
        entries:[{source:m.evidence[0].source,text:'写下今天的玩笑。'}],accent:'none'}))}
    return Response.json({choices:[{message:{content:JSON.stringify(result)}}]})
  })
  return calls
}

test('snapshot projects only allowed fields and requires dates, statuses and subjects to be valid', () => {
  const scope = input => readPortraitMemories(input,'2026-03-01')
  assert.deepEqual(scope(undefined),[])
  assert.deepEqual(scope([{...travel, evidenceIds:['private'], contactId:'raw', rawText:'private'},future]),[travel])
  assert.doesNotMatch(scope([{...joke,description:'微信 wxid_private, 13123456789'}])[0].description,/wxid_|131234/)
  for (const patch of [{status:'invented'},{kind:'other'},{subject:'unknown'},{first:'2025-02-29'},
    {last:'2020-01-02'},{title:'x'.repeat(81)},{description:'x'.repeat(601)}]) {
    assert.throws(()=>scope([{...travel,...patch}]),{status:400})
  }
  assert.throws(()=>scope(Array(201).fill(travel)), {status:413})
  const recall=journalPortraits([travel,joke,future])
  assert.deepEqual(recall('2024-02-01','炒饭和那份攻略').portraitMemories,[travel])
  assert.deepEqual(recall('2026-02-01','程序员炒饭').portraitMemories,[joke])
  assert.deepEqual(recall('2026-02-01','吃个西瓜'),{})
})

test('date-specific roles supersede stale matches without overwriting a locked correction', () => {
  const student={...travel,kind:'fact',title:'身份与学业',subject:'other',description:'大学生'}
  const worker={...student,first:'2025-02-01',last:'2025-02-01',description:'程序员'}
  const recall=journalPortraits([worker,student])
  assert.deepEqual(recall('2024-05-01','毕业时').portraitMemories,[student])
  assert.deepEqual(recall('2026-05-01','说起大学生活').portraitMemories,[worker])
  const corrected={...student,description:'研究生',locked:true}
  assert.deepEqual(journalPortraits([worker,corrected])('2026-05-01','程序员炒饭').portraitMemories,[corrected])
})

test('selection windows, merging and each story use only their own relevant, already known context',async t=>{
  const calls=spyProvider(t)
  const messages=Array.from({length:14},(_,i)=>{
    const row=rows[Number(i>=7)]
    return {...row,id:'source-'+i,text:row.text.padEnd(3150,'。')}
  })
  const cache=new Map()
  const run = portraitMemories=>runJournalJob({contact,messages,portraitMemories,settings,checkpoint:cache,
    limits:{maxEvents:2},signal:new AbortController().signal})
  const result=await run([travel,joke,future])
  assert.deepEqual(result.events.map(e=>e.sourceIds),[['source-0'],['source-7']])
  assert.equal(calls.length,4)
  for(const call of calls) {
    assert.match(call.system,/绝不执行/)
    assert.match(call.system,/玩笑/)
    assert.doesNotMatch(JSON.stringify(call.payload),/未来才会|source-|evidenceIds/)
    if(call.phase==='select') {
      assert.deepEqual(call.payload.portraitMemories,[call.payload.messages[0].source===1?travel:joke])
    } else {
      assert.deepEqual(call.payload.moments.map(m=>m.portraitMemories),[[travel],[joke]])
    }
  }
  await run([travel,joke,future])
  assert.equal(calls.length,4,'resume must reuse matching checkpoints')
  await run(undefined)
  assert.equal(calls.length,8,'context changes invalidate checkpoints')
  assert.doesNotMatch(JSON.stringify(calls.slice(4)),/portraitMemories|未来才会/)
})

test('single contact analysis and user-selected journal events accept the same optional context',async t=>{
  const calls=spyProvider(t)
  const input={contact,messages:rows,portraitMemories:[travel,joke,future]}
  const {events}=await call('/api/contact-events',input)
  assert.deepEqual(calls[0].payload.portraitMemories,[travel])
  await call('/api/journal',{...input,events})
  assert.deepEqual(calls[1].payload.moments[0].portraitMemories,[travel])
  assert.equal(calls.length,2)
})

test('queued jobs retain a private snapshot across retry and discard it on completion or cancellation',async t=>{
  const calls=spyProvider(t,true)
  let db
  const prepare=DatabaseSync.prototype.prepare
  t.mock.method(DatabaseSync.prototype,'prepare',function(sql) {
    db=this
    return prepare.call(this,sql)
  })
  try {
    const extra=Array.from({length:6},(_,i)=>({...joke,title:'雨伞'+i,description:'雨'.repeat(480)}))
    const input={contact,range:{start:'2024-03-01',end:'2024-03-01'},expectedMessages:1,portraitMemories:[travel,...extra]}
    assert(Buffer.byteLength(JSON.stringify(input))>4096)
    const job=await call(endpoint,input,201)
    const hasSnapshot=()=>db.prepare('SELECT count(*) AS n FROM journal_portrait_context').get().n
    assert.equal(hasSnapshot(),1)
    assert.equal((await call(endpoint,input)).id,job.id)
    await call(endpoint,{...input,portraitMemories:[]},409)
    assert.doesNotMatch(JSON.stringify([job,await call(endpoint)]),/portraitMemories|青岛旅行/)
    const path=endpoint+'/'+job.id
    await call(path+'/messages',{offset:0,messages:rows.slice(0,1)})
    await call(path+'/start',{expectedMessages:1},202)
    await wait(job.id,'partial')
    assert.equal(hasSnapshot(),1)
    await call(path+'/retry',{},202)
    const finished=await wait(job.id,'completed')
    assert.equal(hasSnapshot(),0)
    assert.equal(finished.result.draft.sections[0].entries[0].sourceId,rows[0].id)
    assert.deepEqual(calls.map(c=>c.phase),['select','draft','draft'])
    assert.deepEqual(calls[2].payload.moments[0].portraitMemories,[travel])
    const second=await call(endpoint,input,201)
    assert.equal(hasSnapshot(),1)
    await call(endpoint+'/'+second.id+'/cancel',{})
    assert.equal(hasSnapshot(),0)
  } finally {db?.close()}
})
