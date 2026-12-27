import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createServer } from 'vite'

const vite = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true } })
after(() => vite.close())
const { analyzeAnnualPlans } = await vite.ssrLoadModule('/src/domain/annualPlans.ts')

const msg = (id, contactId, at, sender, text) => ({ id, contactId, at, sender, text })

test('plan analysis follows a concrete meal from proposal to evidence of completion', () => {
  const rows = [
    msg('a1', 'a', '2026-05-08T17:16:00', 'other', '明天我请你吃拉面。'),
    msg('a2', 'a', '2026-05-08T17:17:00', 'self', '好，还是北门那家吧。'),
    msg('a3', 'a', '2026-05-09T19:36:00', 'self', '谢谢你请我吃拉面！'),
  ]
  const [plan] = analyzeAnnualPlans(rows)
  assert.equal(plan.title, '吃拉面')
  assert.equal(plan.status, '有成行记录')
  assert.equal(plan.evidence.length, 3)
  assert.equal(plan.spanDays, 1)
})

test('unrelated one-sided verbs and a different contact do not become evidence', () => {
  const rows = [
    msg('a1', 'a', '2026-01-01T09:00:00', 'self', '今天还回来吗'),
    msg('b1', 'b', '2026-01-01T09:01:00', 'other', '好，晚上吃饭'),
    msg('a2', 'a', '2026-01-02T09:00:00', 'self', '我去上课了'),
  ]
  assert.deepEqual(analyzeAnnualPlans(rows), [])
})

test('a postponed plan remains postponed and is not called completed without evidence', () => {
  const rows = [
    msg('a1', 'a', '2026-10-07T17:45:00', 'self', '下次我请你吃火锅。'),
    msg('a2', 'a', '2026-10-07T17:46:00', 'other', '等天冷了去！'),
  ]
  const [plan] = analyzeAnnualPlans(rows)
  assert.equal(plan.title, '吃火锅')
  assert.equal(plan.status, '已约定')
})

test('same phrase on separate dates can represent separate plans', () => {
  const rows = [
    msg('a1', 'a', '2026-01-01T09:00:00', 'self', '周末的展览有空一起看吗？'),
    msg('a2', 'a', '2026-04-01T09:00:00', 'self', '周末的展览有空一起看吗？'),
  ]
  assert.equal(analyzeAnnualPlans(rows).length, 2)
})
