import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { Readable } from 'node:stream'
import { EventEmitter } from 'node:events'
import { setTimeout as wait } from 'node:timers/promises'
import { createServer } from 'vite'

// Isolate both the model settings and SQLite queue from user data.
const dir = await mkdtemp(join(tmpdir(), 'wejourney-review-'))
const server = join(dir, 'server'), data = join(dir, '.wejourney')
await Promise.all([mkdir(server), mkdir(data)])
for (const name of ['modelConnection','generationSettings','journalPortraits','journalJobs','journalModel']) {
  await copyFile(new URL('../server/'+name+'.mjs',import.meta.url),join(server,name+'.mjs'))
}
const endpoint = 'https://fixture.invalid/chat/completions'
await writeFile(join(data,'model-settings.json'),JSON.stringify({ model:'fixture',endpoint }))
const originalDb = process.env.WEJOURNEY_JOURNAL_JOBS_DB
const dbPath = join(data,'jobs.sqlite')
process.env.WEJOURNEY_JOURNAL_JOBS_DB = dbPath
const load = pathToFileURL(join(server,'journalJobs.mjs')).href
const main = (await import(load)).journalJobsMiddleware
if (originalDb === undefined) delete process.env.WEJOURNEY_JOURNAL_JOBS_DB
else process.env.WEJOURNEY_JOURNAL_JOBS_DB = originalDb
const site = await createServer({configFile:false,server:{middlewareMode:true,hmr:false,watch:null},optimizeDeps:{noDiscovery:true}})
const client = await site.ssrLoadModule('/src/domain/journalJobs.ts')
const path='/api/journal/jobs', signal=new AbortController().signal
const range={start:'2026-02-01',end:'2026-02-03'}
const setting={kind:'plan',subject:'both',title:'校门口集合',description:'先到校门口集合，再去咖啡馆。',first:'2026-01-01',last:'',status:'ongoing',locked:true}
const messages=Array.from({length:3},(_,i)=>({
  id:'fixture-source-'+i, sender:i===1?'other':'self', at:'2026-02-02T15:00:0'+i, text:['说好了下次在校门口集合','这条线索我选择跳过','咖啡馆里看了一下午小说'][i],
}))
const dbs = new Set()
const originalPrepare=DatabaseSync.prototype.prepare
DatabaseSync.prototype.prepare=function(...args){ dbs.add(this);return originalPrepare.apply(this,args) }
after(async()=>{
  DatabaseSync.prototype.prepare=originalPrepare
  await site.close()
  for(const db of dbs)db.close()
  if(dirname(dir)===tmpdir())await rm(dir,{recursive:true,force:true,maxRetries:3})
})
async function dispatch(url,init={}) {
  const req=Readable.from(init.body?[Buffer.from(init.body)]:[])
  Object.assign(req,{url,method:init.method??'GET',headers:{host:'127.0.0.1', 'content-type':'application/json'}})
  const res=Object.assign(new EventEmitter(),{
    writeHead(code){this.status=code},end(value){this.response=new Response(value,{status:this.status})},
  })
  await main(req,res,()=>assert.fail('unexpected route '+url))
  return res.response
}
async function call(url,body,expected=200){
  const response=await dispatch(path+url,body?{method:'POST',body:JSON.stringify(body)}:{})
  const result=await response.json()
  assert.equal(response.status,expected,JSON.stringify(result).slice(0,160))
  return result
}
function provider(t,{failDraft=false}={}){
  const calls=[]
  t.mock.method(globalThis,'fetch',async (url,init)=>{
    if (url.startsWith(path))return dispatch(url,init)
    assert.equal(url,endpoint)
    const [,user]=JSON.parse(init.body).messages
    const payload=JSON.parse(user.content)
    calls.push(payload)
    if(payload.contact && failDraft){
      failDraft=false
      return new Response('unavailable',{status:401})
    }
    const output=payload.messages?{moments:payload.messages.map((m,i)=>({
      title:'故事'+i,summary:'故事摘要'+i,sources:[m.source],category:'ordinary',status:'happened',
    }))}:{title:'回忆册',coverTitle:'回忆册',coverCaption:'',sections:payload.moments.map(m=>({
      event:m.event,title:'模型的题目',accent:'none',entries:[{text:'记下这一次的事情。',source:m.evidence[0].source}],
    }))}
    return Response.json({choices:[{message:{content:JSON.stringify(output)}}]})
  })
  return calls
}
async function until(id,status){
  const due=Date.now()+5000
  let job
  do {
    job=await client.readJournalJob(id,signal)
    if(job.status===status)return job
    await wait(8)
  }while(Date.now()<due)
  assert.fail('Expected '+status+', received '+job.status+' '+job.error)
}
async function start(name,limit=2){
  const input={contact:{id:name,name},range,expectedMessages:messages.length,portraitMemories:[setting],maxEvents:limit}
  const created=await call('/review',input,201)
  assert.equal(created.status,'uploading')
  assert.equal(created.candidateLimit,Math.max(12,2*limit))
  assert.equal(created.maxEvents,limit)
  assert.equal(created.review,true)
  await client.submitJournalMessages(created,messages,signal,()=>{})
  return until(created.id,'awaiting_selection')
}
test('selection is persisted without holding the worker or exposing summaries in the jobs list',async t=>{
  const calls=provider(t)
  const job=await start('待确认的好友')
  assert.equal(job.candidateCount,3)
  assert.equal(job.candidates.length,3)
  assert.equal(client.journalJobPending(job),false)
  assert.match(client.journalJobLabel(job),/3 件候选故事/)
  const listing=await client.listJournalJobs(undefined,signal)
  assert.equal(listing.jobs[0].candidateCount,3)
  assert.doesNotMatch(JSON.stringify(listing),/故事摘要|校门口|fixture-source|candidates/)
  const other=await start('另一位好友')
  assert.equal(calls.length,2)
  assert.ok(calls.every(c=>c.messages))
  const fromDb=[...dbs][0].prepare('SELECT candidates FROM journal_reviews WHERE job_id=?').get(job.id)
  assert.deepEqual(JSON.parse(fromDb.candidates),job.candidates)
  assert.deepEqual((await client.readJournalJob(job.id,signal)).candidates,job.candidates)
  const item={eventId:job.candidates[0].id,mode:'text'}
  for(const selection of [[],[item,item],[null],[{...item,mode:'bad'}],[{...item,eventId:other.candidates[0].id}],
    [{...item,title:' '}],[{...item,title:'a'.repeat(25)}],job.candidates.map(e=>({...item,eventId:e.id}))]){
    await assert.rejects(client.confirmJournalSelection(job.id,selection,signal),{status:400})
  }
  assert.equal((await client.readJournalJob(job.id,signal)).status,'awaiting_selection')
  await assert.rejects(client.changeJournalJob(job.id,'retry',signal),{status:409})
  assert.equal(calls.length,2)
  for(const task of [job,other]){
    const cancelled=await client.changeJournalJob(task.id,'cancel',signal)
    assert.equal(cancelled.status,'cancelled')
    assert.equal(cancelled.candidates,undefined)
    await assert.rejects(client.confirmJournalSelection(task.id,[item],signal),{status:409})
    const db=[...dbs][0]
    for(const table of ['journal_messages','journal_portrait_context','journal_checkpoints']){
      assert.equal(db.prepare('SELECT count(*) n FROM '+table+' WHERE job_id=?').get(task.id).n,0)
    }
    assert.equal(db.prepare('SELECT candidates FROM journal_reviews WHERE job_id=?').get(task.id).candidates,null)
  }
})
test('confirmed chapters preserve title and mode, skip excluded anchors and only resume writing on retry',async t=>{
  const calls=provider(t,{failDraft:true})
  const job=await start('重新开始')
  const [a,omitted,b]=job.candidates
  const selection=[{eventId:b.id,mode:'text'},{eventId:a.id,mode:'image',title:'那个老地方'}]
  const queued=await client.confirmJournalSelection(job.id,selection,signal)
  assert.equal(queued.status,'queued')
  const paused=await until(job.id,'partial')
  assert.equal(paused.candidates,undefined)
  assert.equal((await client.confirmJournalSelection(job.id,[...selection].reverse(),signal)).status,'partial')
  await assert.rejects(client.confirmJournalSelection(job.id,[selection[0]],signal),{status:409})
  await client.changeJournalJob(job.id,'retry',signal)
  const completed=await until(job.id,'completed')
  assert.equal(completed.result.events.length,3)
  assert.deepEqual(completed.result.events[1],omitted)
  assert.equal(completed.result.events[0].title,selection[1].title)
  assert.deepEqual(completed.result.draft.sections.map(s=>s.eventIds),[[a.id],[b.id]])
  assert.equal(completed.result.draft.sections[0].title,selection[1].title)
  assert.equal(completed.result.draft.sections[1].title,'模型的题目')
  assert.deepEqual(new Set(completed.result.selection.map(row=>row.mode)),new Set(['text','image']))
  assert.equal((await client.confirmJournalSelection(job.id,selection,signal)).status,'completed')
  assert.deepEqual(calls.map(c=>c.messages?'select':'draft'),['select','draft','draft'])
  assert.doesNotMatch(JSON.stringify(calls.slice(1)),/这条线索我选择跳过|故事摘要1|fixture-source/)
  assert.equal(calls[2].moments[0].portraitMemories[0].title,setting.title)
})
test('client distinguishes review and automatic requests and cannot bypass selection on stale servers',async t=>{
  const calls=provider(t)
  const contact={id:'客户端',name:'客户端'}
  const job=await client.createJournalJob(contact,range,messages.length,signal,[setting],true)
  assert.equal(job.review,true)
  assert.equal((await client.createJournalJob(contact,range,messages.length,signal,[setting],true)).id,job.id)
  await assert.rejects(client.createJournalJob(contact,range,messages.length,signal,[setting]),{status:409})
  await client.changeJournalJob(job.id,'cancel',signal)
  const auto=await client.createJournalJob(contact,range,messages.length,signal,[setting])
  assert.equal(auto.review,undefined)
  await client.submitJournalMessages(auto,messages,signal,()=>{})
  const completed=await until(auto.id,'completed')
  assert.equal(completed.result.draft.sections.length,3)
  assert.equal(completed.result.selection,undefined)
  assert.equal(calls.length,2)
  const unsupported=t.mock.method(globalThis,'fetch',async url=>{
    assert.equal(url,path+'/review')
    return Response.json({error:'旧服务'},{status:404})
  })
  await assert.rejects(client.createJournalJob(contact,range,messages.length,signal,[setting],true),/不支持选材清单/)
  assert.equal(unsupported.mock.callCount(),1)
})

test('a matching saved list reaches review without calling the model and writes only the newly chosen story',async t=>{
  const calls=provider(t)
  const contact={id:'回看上次选材',name:'合成样例'}
  const prior=await start(contact.id)
  const saved=prior.candidates
  await client.changeJournalJob(prior.id,'cancel',signal)
  assert.equal(calls.length,1)
  const create=events=>client.createJournalJob(contact,range,messages.length,signal,[setting],true,events)
  const job=await create(saved)
  assert.equal((await create(saved)).id,job.id)
  await assert.rejects(create(saved.slice(0,2)),{status:409})
  await assert.rejects(create(undefined),{status:409})
  const waiting=await client.submitJournalMessages(job,messages,signal,()=>{})
  assert.equal(waiting.status,'awaiting_selection')
  assert.deepEqual(waiting.candidates,saved)
  assert.equal(waiting.candidateCount,3)
  assert.equal(calls.length,1)
  const choice={eventId:saved[1].id,mode:'text',title:'重新翻到那一页'}
  await client.confirmJournalSelection(job.id,[choice],signal)
  const completed=await until(job.id,'completed')
  assert.equal(calls.length,2)
  assert.equal(calls[1].messages,undefined)
  assert.equal(calls[1].moments.length,1)
  assert.doesNotMatch(JSON.stringify(calls[1]),/说好了下次在校门口集合|咖啡馆里看了一下午小说/)
  assert.deepEqual(completed.result.draft.sections.map(s=>[s.title,s.eventIds]),[[choice.title,[choice.eventId]]])
})

test('invalid or stale saved selections are rejected locally without falling back to model extraction',async t=>{
  const calls=provider(t)
  const prior=await start('原联系人')
  await client.changeJournalJob(prior.id,'cancel',signal)
  const input={contact:{id:'另一联系人',name:'样例'},range,maxEvents:2,expectedMessages:messages.length}
  const item={...prior.candidates[0],id:'legacy-event'}
  await call('',{...input,reuseEvents:[item]},400)
  for(const reuseEvents of [prior.candidates,[],[item,item],[{...item,sourceIds:[]}],[{...item,status:'bad'}]]){
    await call('/review',{...input,reuseEvents},400)
  }
  await call('/review',{...input,reuseEvents:Array.from({length:13},(_,i)=>({...item,id:'id-'+i}))},413)
  const job=await call('/review',{...input,reuseEvents:[{...item,sourceIds:['outside-selection']} ]},201)
  await assert.rejects(client.submitJournalMessages(job,messages,signal,()=>{}),{status:400})
  const blocked=await client.readJournalJob(job.id,signal)
  assert.equal(blocked.status,'uploading')
  assert.equal(blocked.candidates,undefined)
  await client.changeJournalJob(job.id,'cancel',signal)
  assert.equal(calls.length,1)
})
