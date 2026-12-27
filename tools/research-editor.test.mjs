import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { Readable } from 'node:stream'
import { after, test } from 'node:test'
import { pathToFileURL } from 'node:url'

// Private temporary settings point to an invalid host. Tests never read user
// credentials or send any text outside this process.
const root = await mkdtemp(join(tmpdir(), 'wejourney-editor-'))
after(async () => {
  if (dirname(root) === tmpdir()) await rm(root, { recursive: true, force: true })
})
for (const folder of ['server', '.wejourney']) await mkdir(join(root, folder))
for (const file of ['modelConnection.mjs', 'researchBudget.mjs', 'researchModel.mjs']) {
  await copyFile(new URL('../server/' + file, import.meta.url), join(root, 'server', file))
}
await writeFile(join(root, '.wejourney/model-settings.json'), JSON.stringify({ model: 'test', endpoint: 'https://mock.invalid/editor' }))
const { researchModelMiddleware } = await import(pathToFileURL(join(root, 'server/researchModel.mjs')).href)

function fake(t, ...answers) {
  const requests = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://mock.invalid/editor')
    const [system, user] = JSON.parse(options.body).messages
    requests.push({ prompt: system.content, data: JSON.parse(user.content) })
    const answer = answers.shift()
    return answer instanceof Response ? answer : Response.json({ choices: [{ message: { content: JSON.stringify(answer) } }] })
  })
  return requests
}

const skill = {
  name:'舍友观察', kind:'topic', goal:'他是不是奶龙？', intent:'behavior', anchor:'奶龙', focus:'other',
  style:'parody', background:'拿惦记夜宵的举动开玩笑。', narrative:'从散步的终点写起。',
  dimensions:[{name:'临时加餐',rule:'本来打算干别的事，主动提议去吃夜宵。'}],
  keywords:[], exclusions:[], instructions:'只看对方的真实行为。', questions:['说散步的时候又提了什么？'], gapMinutes:60, chart:'bar',
}
const context = [
  {sender:'self',text:'今晚要不要去操场走一圈呀？',id:'private-id'},
  {sender:'other',text:'可以，顺便看看摊上有没有烤串 wxid_private 13812345678',at:'private-time'},
]
const observation = { sender:'other', label:'临时加餐', subject:'散步', reason:'同意散步后又想起了烤串。', stance:'support', context }
const result = {
  editorial:true, metrics:[{ label:'谈到夜宵', value:'3 次' }], method:'根据上下文判断。', limitations:'只处理文字。',
  observations:[observation,{...observation,stance:'counter',subject:'慢跑',reason:'只聊跑步，未提吃饭。',context:undefined}],
  sources:[{title:'Example',note:'Crossref 题录，仅核对题名。'}],
}
const draft = { title:'奶龙的夜间散步指南', abstract:'说要散步，你惦记的却是夜宵。', sections:[
  {heading:'散步的终点',paragraphs:['我们谈过 {{m1}} 夜宵。那回我提议去操场，你倒是答应得痛快，顺便打听起了烤串。']},
], conclusion:'这份对烤串的惦记确实像奶龙。' }
const edited = {...draft, conclusion:'论规划散步路线，你确实有点像奶龙。'}

async function write(patch={}, plan=skill) {
  const req=Readable.from([Buffer.from(JSON.stringify({ skill:plan,start:'2025-01-01',end:'2025-10-30',messageCount:40,result:{...result,...patch} }))])
  Object.assign(req,{method:'POST',url:'/api/research/write',headers:{host:'localhost','content-type':'application/json'}})
  const res=Object.assign(new EventEmitter(),{writeHead(status){this.status=status},end(value){this.value=JSON.parse(value)}})
  await researchModelMiddleware(req,res,()=>assert.fail('unexpected routing'))
  return {status:res.status,...res.value}
}

test('separate editor receives only verified fields, placeholders, attribution and counterexamples', async t=>{
  const calls=fake(t,{...draft,rogue:'private-comment'},edited)
  const response=await write()
  assert.equal(response.status,200)
  assert.equal(response.edited,true)
  assert.equal(response.editFailed,false)
  assert.equal(response.conclusion,edited.conclusion)
  assert.match(response.sections[0].paragraphs[0],/3 次/)
  assert.equal(calls.length,2)
  assert.match(calls[0].prompt,/一本正经/)
  assert.match(calls[1].prompt,/独立的中文编辑/)
  assert.deepEqual(calls[1].data.draft,draft)
  assert.deepEqual(calls[0].data.observations[0].context.map(turn=>turn.sender),['self','other'])
  assert.equal(calls[0].data.observations[1].stance,'counter')
  assert.doesNotMatch(JSON.stringify(calls),/private-id|private-time|private-comment|13812345678|wxid_/)
})

test('a draft that drifts away from the character is repaired before editing, at most three calls',async t=>{
  const calls=fake(t,{...draft,title:'装饰画是话题还是称呼？'},draft,edited)
  const response=await write()
  assert.equal(response.status,200)
  assert.equal(response.repaired,true)
  assert.equal(response.edited,true)
  assert.match(calls[1].data.correction,/anchor/)
  assert.equal(calls.length,3)
  assert.doesNotMatch(JSON.stringify(calls[1].data),/装饰画/)
})

test('fabricated quotes, new numbers, metadata citations, leaked context or editor errors retain only the validated draft',async t=>{
  const failures=[{...edited,abstract:'你说“随便点”。'},{...edited,abstract:'出现 37 次。'},
    {...edited,abstract:'这件事符合研究结论[1]。'},{...edited,abstract:context[0].text},
    {...edited,abstract:'选区内的事件归并仍在继续。'},{...edited,conclusion:'他是个好朋友。'},
    new Response('private error',{status:503})]
  const calls=fake(t,...failures.flatMap(f=>[draft,f]))
  for(const failure of failures) {
    const response=await write()
    assert.equal(response.status,200,JSON.stringify(failure))
    assert.equal(response.edited,false)
    assert.equal(response.editFailed,true)
    assert.equal(response.conclusion,draft.conclusion)
    assert.doesNotMatch(JSON.stringify(response),/private error/)
  }
  assert.equal(calls.length,failures.length*2)
})

test('an analogy with only counterevidence cannot silently pass as a positive finding',async t=>{
  const cautious={...draft,abstract:'眼下还不能下结论。',sections:[{heading:'这回说的是跑步',paragraphs:['那回你只提了跑步。']}],
    conclusion:'只凭这件事，还看不出你像不像奶龙。'}
  const calls=fake(t,draft,cautious,draft)
  const response=await write({observations:[result.observations[1]],caseStudy:true})
  assert.equal(response.status,200)
  assert.equal(response.conclusion,cautious.conclusion)
  assert.equal(response.editFailed,true)
  assert.match(calls[1].data.correction,/没有支持/)
})

test('bounded contexts, sender validation and legacy write isolation',async t=>{
  const calls=fake(t,draft)
  for(const observations of [Array(13).fill(observation),...[Array(7).fill(context[0]),[{sender:'third',text:'无效'}],
    [{sender:'other',text:'长'.repeat(221)}]].map(context=>[{...observation,context}]),[{...observation,stance:'fake'}]]) {
    assert.equal((await write({observations})).status,400)
  }
  assert.equal(calls.length,0)
  const response=await write({editorial:false})
  assert.equal(response.status,200)
  assert.equal(response.edited,undefined)
  assert.equal(calls.length,1)
  assert.equal(calls[0].data.observations[0].context,undefined)
})
