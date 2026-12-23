import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createServer } from 'vite'

const vite = await createServer({ configFile:false, server:{middlewareMode:true, hmr:false, watch:null}, optimizeDeps:{noDiscovery:true} })
after(() => vite.close())
const { analyzeResearch } = await vite.ssrLoadModule('/src/domain/research/analyze.ts')
const { builtinSkills, blankSkill } = await vite.ssrLoadModule('/src/domain/research/skills.ts')
const [night, affinity, dinner] = builtinSkills
const messages = (...lines) => lines.map(([at, sender, text], n) => ({ id:'m'+n, at:'2026-03-'+at, contactId:'friend', sender, text }))
const scores = report => report.metrics.map(metric => metric.value)
const event = (n,label,stance='support') => ({id:'m'+n,label,stance,reason:'fixture'})

test('midnight, repeats, side of the conversation and the quiet interval are respected', () => {
  const rows=messages(['02T23:59:57','self','晚安'], ['03T00:00:02','other','晚安呀'],
    ['03T00:01:02','self','对了，明天在哪里集合'], ['03T00:07:02','other','车站门口见'],
    ['03T00:08:02','other','晚安'], ['03T00:38:02','self','还有一件事'])
  const report=analyzeResearch(night, [...rows.reverse(),rows[0]])
  assert.deepEqual(scores(report), ['1 晚','1 晚','100%','7 分钟'])
  assert.deepEqual(report.charts[0].series[0].values, [0,1,0,0])
  assert.deepEqual(report.evidence.map(e=>e.id),['m0','m1','m2','m3'])
})

test('context and rejected candidates do not turn into verified events', () => {
  const rows=messages(['03T11:00:00','self','我请你吃火锅'],['03T11:01:00','self','我请你吃火锅'],
    ['04T12:00:00','other','谢谢你请我吃火锅'])
  assert.deepEqual(scores(analyzeResearch(dinner,rows)).slice(0,3),['1 次','1 次','0 次'])
  assert.deepEqual(scores(analyzeResearch(dinner,rows,[event(0,'承诺'),event(2,'兑现','unclear')])).slice(0,3),['1 次','0 次','1 次'])
  assert.equal(scores(analyzeResearch(dinner,rows,[]))[0],'0 次')
  assert.equal(scores(analyzeResearch(dinner,rows,[event(0,'承诺'),event(0,'承诺','counter')]))[0],'0 次')
})

test('directional engagement counts each day and dimension once, with no fabricated quotes', () => {
  const rows=messages(['03T11:00:00','self','我来帮你拿'],['03T11:00:01','self','我帮你拿行李'],
    ['03T11:01:00','other','辛苦了'],['04T11:00:00','other','没事的，别担心'])
  const report=analyzeResearch(affinity,rows,[event(0,'投入维系'),event(1,'投入维系'),event(2,'理解回应'),event(3,'理解回应')])
  assert.deepEqual(scores(report),['12.5 分','25 分','1 天','2 天'])
  assert.deepEqual(report.table.rows[2],['投入维系','1','0'])
  assert.ok(report.evidence.every(e=>rows.some(row=>row.id===e.id && row.sender===e.sender && row.text===e.text)))
})

test('custom research respects exclusions, repeated keywords and zero denominators', () => {
  const skill={...blankSkill('聊了多少次旅行'),keywords:['青岛','青旅'],exclusions:['啤酒']}
  const rows=messages(['01T19:00:00','self','青岛青旅'],['01T19:01:00','other','青岛啤酒'],['02T19:01:00','other','去青岛吧'])
  assert.deepEqual(scores(analyzeResearch(skill,rows)),['2 条','2 天','2 轮','50%'])
  assert.deepEqual(scores(analyzeResearch(skill,rows,[])),['0 条','0 天','0 轮','—'])
})
