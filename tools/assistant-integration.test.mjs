import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'
import { affinityReviewPlan } from '../server/archiveAssistant.mjs'

// Use the same client code as the app with in-memory persistence and no browser profile.
const vite=await createServer({
  configFile:false,server:{middlewareMode:true,hmr:false,watch:null},optimizeDeps:{noDiscovery:true},
  plugins:[{
    name:'in-memory-review-test',enforce:'pre',
    resolveId(id,from) {
      if(id==='./research/store' && from?.endsWith('/assistantReview.ts'))return '\0review-cache'
    },
    load(id) {
      if(id==='\0review-cache')return 'const cache=new Map();export const loadReviewBatch=async k=>cache.get(k);export const saveReviewBatch=async(k,v)=>cache.set(k,v)'
    },
  }],
})
after(()=>vite.close())
const {default:Assistant}=await vite.ssrLoadModule('/src/features/assistant/ArchiveAssistant.tsx')
const {default:Affinity}=await vite.ssrLoadModule('/src/features/assistant/AffinityResult.tsx')
const {Chat}=await vite.ssrLoadModule('/src/features/overview/Overview.tsx')
const {demoArchive}=await vite.ssrLoadModule('/src/domain/fixture.ts')
const {runReview,reviewPlan}=await vite.ssrLoadModule('/src/domain/assistantReview.ts')
const {prepareRows}=await vite.ssrLoadModule('/src/domain/archiveAssistant.ts')
const selectedId='ayuan'
const contact=demoArchive.contacts.find(c=>c.id===selectedId)
const messages=demoArchive.messages.filter(m=>m.contactId===selectedId)
const {rows,sourceIds}=prepareRows(messages)

test('assistant, stories and local score render from one demo contact without model calls', t=>{
  t.mock.method(globalThis,'fetch',()=>assert.fail('local view called network'))
  const page=(tab,id=selectedId)=>renderToStaticMarkup(h(Assistant,{archive:demoArchive,demo:true,tab,selectedId:id}))
  assert.match(page('ask'),/谁更常开聊/)
  assert.match(page('stories'),/一直没出发的青岛之旅/)
  assert.doesNotMatch(page('stories','xiaoman'),/一直没出发的青岛之旅/)
  assert.match(page('ask','dorm'),/没有找到这位好友的私聊档案/)
  const table=page('affinity')
  for(const label of ['本地互动指数','自愿交往','个人重视','投入维系','理解回应','原话依据']) assert.ok(table.includes(label))
  assert.equal(contact.affinity,86)
})

test('an interrupted review reuses completed batches, isolates the contact and resolves original quotes', async t=>{
  const plan=reviewPlan(rows,'friend',0)
  plan.parallel=1
  let requests=0, failSecond=true
  t.mock.method(globalThis,'fetch',async(path,init)=>{
    if(path==='/api/settings/model')return Response.json({configured:true,model:'offline',endpoint:'https://mock.invalid'})
    assert.equal(path,'/api/research/affinity-review')
    requests++
    if(requests===2 && failSecond)return Response.json({error:'fixture interruption'},{status:503})
    const body=JSON.parse(init.body)
    const first=body.messages[0]
    assert.equal(first.contactId,undefined)
    assert.match(first.id,/^m\d+$/)
    return Response.json(affinityReviewPlan(body).parse({events:[
      {day:first.day,summary:'整理示例',signals:[{sender:first.sender,dimension:0,positive:0.5,negative:0,sourceIds:[first.id]}]},
    ]}))
  })
  const run=(scope='friend-a')=>runReview(plan,scope,new AbortController().signal,()=>{})
  await assert.rejects(run(),/fixture interruption/)
  failSecond=false
  const {reused,events}=await run()
  assert.equal(reused,1)
  assert.equal(events.length,plan.inputs.length)
  assert.equal(requests,plan.inputs.length+1)
  assert.equal((await run('friend-b')).reused,0)
  const index=1
  const messageId=sourceIds.get(events[index].signals[0].sourceIds[0])
  const original=messages.find(m=>m.id===messageId)
  const output=renderToStaticMarkup(h(Affinity,{messages,events,sourceIds,index,busy:false}))
  assert.ok(output.includes(original.text))
  assert.match(output,/追问依据/)
  const html=renderToStaticMarkup(h(Chat,{contact,messages,messageId,backLabel:'返回聊天助手'}))
  assert.ok(html.includes(original.text))
  assert.match(html,/is-target/)
  assert.match(html,/返回聊天助手/)
})
