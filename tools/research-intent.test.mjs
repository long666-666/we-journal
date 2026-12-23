import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createPlan, extractionPlan } from '../server/researchModel.mjs'

// The plans are pure request/response validators. These fixtures exercise the
// exact production prompts without opening model settings or making requests.
const goal = '判断一下我的舍友是不是奶龙？'
const skill = {
  goal, name: '舍友的奶龙时刻', kind: 'topic', intent: 'behavior', anchor: '奶龙',
  background: '这里把看到吃的就改主意、总能给改口找个好理由当作玩笑标准。',
  style: 'parody', narrative: '从一次破例写起，找出他守住计划的反例，最后回答他像不像奶龙。',
  questions: ['他说过的计划后来怎么样了？'], keywords: [], exclusions: [],
  focus: 'other', grouping: 'episode', chart: 'paired', gapMinutes: 30,
  literature: 'procrastination self regulation', instructions: '从行为的起因和转折找证据，也找相反的例子。',
  dimensions: [
    { name: '食物改变了计划', rule: '明确为食物改变计划。单纯点菜不计。' },
    { name: '给破例找理由', rule: '用新的说法为改口辩护。正常改期不计。' },
  ],
}
const naming = {
  ...skill, intent: 'reference', name: '角色在对话中是话题还是称呼', goal: '有没有叫过对方奶龙？',
  dimensions: [{ name: '讨论角色', rule: '出现角色名。' }, { name: '接梗', rule: '回应称呼。' }],
}
test('an analogy keeps the user question and rejects a drift into name counting', () => {
  const plan = createPlan({ goal })
  assert.equal(plan.repair, true)
  assert.throws(() => plan.parse(naming), /外号/)
  assert.throws(() => plan.parse({ ...naming, intent: undefined, anchor: undefined }), /外号/)
  assert.throws(() => plan.parse({ ...skill, anchor: '别的角色' }), /原问题/)
  assert.throws(() => plan.parse({ ...skill, dimensions: naming.dimensions }), /行为/)
  const result = plan.parse({ ...skill, goal: '他会不会说起这只龙？', script: 'forbidden()' }).skill
  assert.equal(result.goal, goal)
  assert.equal(result.script, undefined)
  for (const key of ['intent','anchor','background','style','narrative','dimensions','focus']) assert.deepEqual(result[key], skill[key])
  const next = createPlan({ goal: '换成温柔一点的写法', previous: result })
  assert.equal(next.payload.previous.anchor, '奶龙')
  assert.equal(next.parse({ ...result, style: 'warm' }).skill.style, 'warm')
  assert.throws(() => next.parse(naming), /外号/)
})

test('nickname and analogy questions about the same character stay distinct, across other names too', () => {
  const literal = createPlan({ goal: '奶龙是不是我给他起的外号？' })
  assert.equal(literal.parse(naming).skill.intent, 'reference')
  const other = createPlan({ goal: '你看他像不像一只仓鼠？' })
  const result = other.parse({ ...skill, anchor: '仓鼠', style: undefined, literature: 'lexical alignment' }).skill
  assert.equal(result.anchor, '仓鼠')
  assert.equal(result.style, 'parody')
  assert.equal(result.literature, undefined)
  assert.doesNotMatch(other.prompt, /奶龙/)
})

test('a single scene can support two distinct observations without ever saying the character name', () => {
  const messages = ['说好今天不吃夜宵的呢？', '明天才开始，今晚多吃一碗算预支。', '不行，这次我要坚持，奶茶也不买了。', '奶龙！', '奶龙装饰画'].map((text,i) =>
    ({ id: 'msg-'+i, sender: i ? 'other' : 'self', at:'2026-08-01T09:20:0'+i, text }))
  const plan = extractionPlan({ skill, messages, targetIds: messages.map(m=>m.id) })
  const hit = { id:2, sourceIds:[2,1], stance:'support', basis:'action', subject:'夜宵破例',
    label:skill.dimensions[0].name, reason:'把不吃夜宵的计划往后挪，好多吃一碗。' }
  const second = { ...hit, label:skill.dimensions[1].name, reason:'把今晚加餐说成预支。' }
  const counter = { ...hit, id:3, sourceIds:[3], stance:'counter', subject:'拒绝奶茶', reason:'为坚持计划主动拒绝奶茶。' }
  const bareName = { ...hit, id:4, sourceIds:[4] }
  const mention = { ...hit, id:5, sourceIds:[5], basis:'mention' }
  const { events } = plan.parse({ checked:5, events:[hit,second,counter,bareName,mention] })
  assert.deepEqual(events.map(e=>e.id), ['msg-1','msg-1','msg-2'])
  assert.deepEqual(events[0].sourceIds, ['msg-0','msg-1'])
  assert.equal(events[2].stance, 'counter')
  assert.throws(() => plan.parse({ checked:5, events:[hit,{...hit,subject:'改名重复'}] }), /重复/)
  assert.throws(() => plan.parse({ checked:5, events:[{...hit,id:1}] }), /发言归属/)
})

test('editorial fields cannot bypass the skill limits or privacy boundaries', () => {
  for (const invalid of [{intent:'autocode'}, {anchor:'wxid_private'}, {anchor:''}, {style:'arbitrary'},
    {narrative:'<script>run()</script>'}, {background:'a'.repeat(401)}, {narrative:'a'.repeat(301)},
    {background:'凭聊天推断对方的性取向'}]) {
    assert.throws(() => createPlan({ goal, previous: { ...skill,...invalid } }), e=>e.status===400)
  }
})
