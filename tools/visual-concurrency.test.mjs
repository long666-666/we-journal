import assert from 'node:assert/strict'
import { test, after } from 'node:test'
import { EventEmitter } from 'node:events'
import { Readable } from 'node:stream'
import { copyFile, mkdir, mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { pathToFileURL } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'

const root = await mkdtemp(join(tmpdir(), 'wejourney-queue-test-'))
const dir = join(root, 'server')
const data = join(root, '.wejourney')
await Promise.all([mkdir(dir), mkdir(data)])
for (const name of ['generationSettings.mjs', 'modelConnection.mjs', 'storyVisualJobs.mjs', 'imageModel.mjs']) {
  await copyFile(new URL('../server/' + name, import.meta.url), join(dir,name))
}
process.env.WEJOURNEY_STORY_VISUAL_JOBS_DB = join(data, 'visual.sqlite')
for (const name of ['image', 'model']) await writeFile(join(data, name + '-settings.json'),
  JSON.stringify({ endpoint: 'https://mock.invalid/' + name, model: name === 'model' ? 'text' : 'gpt-image-1' }))
const old = { maxMessages: 600, maxEvents: 14, maxWindows: 20 }
await writeFile(join(data,'generation-settings.json'),JSON.stringify(old))
const { generationSettingsMiddleware, readGenerationLimits } = await import(pathToFileURL(join(dir,'generationSettings.mjs')).href)
const { storyVisualJobsMiddleware } = await import(pathToFileURL(join(dir,'storyVisualJobs.mjs')).href)
after(async () => {
  if (dirname(root) === tmpdir()) await rm(root,{recursive:true,force:true,maxRetries:1}).catch(()=>{})
})
const endpoint='/api/journal/visual-jobs'
async function call(path='', body, status=200) {
  const setting=path==='limits'
  const req=Readable.from(body?[Buffer.from(JSON.stringify(body))]:[])
  Object.assign(req,{url:setting?'/api/settings/generation':endpoint+path, method:body?setting?'PUT':'POST':'GET',
    headers:{host:'localhost','content-type':'application/json'}})
  const res=Object.assign(new EventEmitter(),{writeHead(s){this.status=s},end(raw){this.value=JSON.parse(raw)}})
  await (setting?generationSettingsMiddleware:storyVisualJobsMiddleware)(req,res,()=>assert.fail('not routed'))
  assert.equal(res.status,status,JSON.stringify(res.value).slice(0,160))
  return res.value
}
async function wait(check) {
  const stop = Date.now()+6000
  while (Date.now()<stop) { const result = await check(); if(result) return result; await delay(15) }
  assert.fail('queue did not reach expected state')
}
const batch=(prefix,n)=>({contactId:'abc',bookTitle:'测试书',characterContext:'我/self：性别男。好友/other：性别男。',
  sections:Array.from({length:n},(_,i)=>({id:prefix+i,title:prefix+i,entries:[{text:'雨中打伞'}]}))})

test('bounded concurrent image requests, deduplication, retry, setting changes and cancellation',async t=>{
  assert.deepEqual(await readGenerationLimits(),{...old,imageConcurrency:3})
  for(const bad of [0,7,1.5,'3',null]) await call('limits',{...old,imageConcurrency:bad},400)
  let inFlight=0, peak=0, aborted=0, failed=false, blocking=true
  const calls=[]
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    const b=JSON.parse(init.body)
    if(url.endsWith('/model')){
      const chapter=JSON.parse(b.messages[1].content)
      return Response.json({choices:[{message:{content:JSON.stringify({decision:'generate',prompt:'雨中打伞 '+chapter.title,evidence:'打伞',summary:'打伞'})}}]})
    }
    assert.equal(url,'https://mock.invalid/image')
    assert.match(b.prompt,/两人同时出现时均为男性/)
    calls.push(b.prompt.match(/打伞 ([a-z]\d+)/)[1])
    peak=Math.max(peak,++inFlight)
    try{
      while(blocking) await delay(5,null,{signal:init.signal})
      await delay(20,null,{signal:init.signal})
      if(b.prompt.includes('a3')&&!failed){ failed=true;return new Response('busy',{status:429}) }
      return Response.json({data:[{b64_json:'iVBORw0KGgo='}]})
    }catch(e){if(init.signal.aborted)aborted++;throw e}finally{inFlight--}
  })
  const first=await call('',batch('a',7),201)
  await wait(()=>inFlight===3)
  assert.equal((await call('',batch('a',7))).id,first.id)
  const snap=await call('/'+first.id)
  assert.equal(snap.sections.filter(s=>s.status==='running').length,3)
  assert.equal(snap.sections.filter(s=>s.status==='queued').length,4)
  await call('limits',{...old,imageConcurrency:2})
  blocking=false
  await wait(async()=> (await call('/'+first.id)).status==='partial')
  assert.equal(peak,3)
  assert.equal(new Set(calls).size,7)
  assert.equal(calls.length,7)
  await call('/'+first.id+'/retry',{},202)
  await wait(async()=> (await call('/'+first.id)).status==='completed')
  assert.equal(calls.length,8)
  assert.equal(calls.at(-1),'a3')
  blocking=true;peak=0
  const second=await call('',batch('b',5),201)
  await wait(()=>inFlight===2)
  await call('/'+second.id+'/cancel',{})
  await wait(()=>aborted===2)
  assert.equal((await call('/'+second.id)).status,'cancelled')
  assert.equal(peak,2)
  assert.equal(calls.length,10)
})
