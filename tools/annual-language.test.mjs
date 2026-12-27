import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createServer } from 'vite'

const vite = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true } })
after(() => vite.close())
const { analyzeLanguage } = await vite.ssrLoadModule('/src/domain/annualLanguage.ts')
const { demoArchive } = await vite.ssrLoadModule('/src/domain/fixture.ts')

// Deliberately reuse id across contacts and senders. These are different records.
const msg = (contactId, at, text, sender = 'self') => ({ id: '42', contactId, at: '2026-03-01T' + at + ':00', text, sender })
const counts = rows => Object.fromEntries(rows.map(({ label, count }) => [label, count]))

test('short replies stay in the right conversation and the cited evidence belongs to one person', () => {
  const messages = [
    msg('a', '09:00', '还差一个人五排'), msg('a', '09:01', '来吗？'),
    msg('b', '09:02', '不去吃饭', 'other'), msg('a', '09:03', '行', 'other'),
    msg('b', '11:00', '学校旁边吃火锅'), msg('b', '11:01', '来吗'),
    msg('a', '11:02', '上号了', 'other'), msg('b', '11:03', '今晚没空', 'other'),
    msg('b', '23:40', '来吗'), msg('a', '23:42', '好啊', 'other'),
  ].reverse()
  const result = analyzeLanguage(messages)
  assert.equal(result.phrase, '来吗')
  assert.deepEqual(counts(result.branches), { 简短回应: 1, 其他回复: 1, 未见回复: 1 })
  const data = result.invites
  assert.equal(data.total, 3)
  assert.equal(data.people, 2)
  assert.deepEqual(counts(data.categories), { 开黑: 1, 吃饭: 1, 未能判断: 1 })
  assert.deepEqual(counts(data.outcomes), { 答应: 1, 婉拒: 1, 未见回复: 1 })
  assert.equal(data.examples.length, 2)
  for (const { evidence, source } of data.examples) {
    assert.ok(evidence.includes(source))
    assert.ok(evidence.every(item => item.contactId === source.contactId && messages.includes(item)))
    assert.deepEqual(evidence.map(m => m.at), evidence.map(m => m.at).sort())
  }
})

test('unknowns, late replies, conflicts of purpose and stated acceptance are not treated as attendance', () => {
  const data = analyzeLanguage([
    msg('a', '09:00', '来吗'), msg('a', '09:01', '不了我在吃饭', 'other'),
    msg('a', '10:00', '来吗'), msg('a', '10:01', '去打球'), msg('a', '10:02', '下次吧', 'other'),
    msg('a', '11:00', '下楼来吗'), msg('a', '11:31', '好', 'other'),
    msg('a', '12:00', '来吗'), msg('a', '12:01', '开黑还是吃饭？', 'other'),
    msg('a', '13:00', '排位，来吗'), msg('a', '13:01', '好像要下雨', 'other'),
    msg('a', '14:00', '吃火锅'), msg('a', '14:11', '来吗'), msg('a', '14:12', '马上来', 'other'),
  ]).invites
  assert.equal(data.total, 6)
  assert.deepEqual(counts(data.categories), { 开黑: 1, 出门: 1, 其他活动: 1, 未能判断: 3 })
  assert.deepEqual(counts(data.outcomes), { 答应: 1, 未明确: 2, 改期: 1, 婉拒: 1, 未见回复: 1 })
})

test('exclude group replies, inbound invitations, unrelated substrings and single occurrences', () => {
  const data = analyzeLanguage([
    msg('group', '09:00', '王者来吗'), msg('group', '09:01', '来吗'), msg('group', '09:02', '好的', 'other'),
    msg('a', '12:00', '今天还回来吗'), msg('a', '12:01', '吃饭来吗', 'other'),
    msg('a', '12:02', '吃饭来吗'), msg('a', '12:03', '来吧', 'other'),
    msg('a', '13:10', '你能起来吗'), msg('a', '14:00', '你能回来吗？'),
  ], [{ id: 'group', kind: 'group', name: '群聊' }])
  assert.equal(data.invites, null)
  assert.equal(analyzeLanguage([msg('a', '01:00', '来吗'), msg('a', '12:00', '来吗')]).invites, null)
})

test('choose a supported recurring invitation and keep each answer attached to only one request', () => {
  const data = analyzeLanguage([
    msg('a', '10:00', '开黑吗？'), msg('a', '10:01', '开黑吗'), msg('a', '10:02', '马上上号', 'other'),
    msg('b', '23:00', '来吗'), msg('b', '23:01', '来吗'), msg('b', '23:02', '来吗'),
  ]).invites
  assert.equal(data.phrase, '开黑吗')
  assert.equal(data.total, 2)
  assert.deepEqual(counts(data.outcomes), { 答应: 1, 未见回复: 1 })
})

test('whole repeated expressions outrank preset hints and the personal cloud excludes other speakers and filler', () => {
  const result = analyzeLanguage([
    msg('a', '09:00', '等我'), msg('a', '10:00', '等我'),
    msg('a', '11:00', '问题不大'), msg('b', '12:00', '问题不大！'), msg('c', '13:00', '问题不大'),
    msg('c', '13:01', '今天 我的 也是 这么 排位 排位'), msg('c', '13:02', '今天 我的 也是 这么 排位'),
    msg('c', '13:03', '食堂', 'other'), msg('c', '13:04', '食堂', 'other'),
  ])
  assert.equal(result.scope, 'self')
  assert.equal(result.phrase, '问题不大')
  assert.equal(result.total, 3)
  assert.equal(result.words.find(row => row.word === '排位').count, 2)
  assert.ok(!result.words.some(row => ['食堂', '今天', '我的', '也是', '这么'].includes(row.word)))
})

test('demo word cloud keeps complete Chinese expressions instead of n-gram fragments', () => {
  const rows = demoArchive.messages.filter(message => message.at.startsWith('2026-') && message.sender === 'self')
  const result = analyzeLanguage(rows, demoArchive.contacts)
  const words = result.words.map(row => row.word)
  assert.ok(words.length > 0)
  assert.ok(!words.some(word => ['我把', '鞋换', '们占', '你们占', '给你们占'].includes(word)))
  assert.ok(!words.some(word => word.length === 2 && ['我把', '鞋换', '给你', '你们', '占座'].includes(word)))
})

test('duplicate imported records do not inflate phrase counts', () => {
  const one = msg('a', '09:00', '问题不大')
  const result = analyzeLanguage([one, { ...one }, msg('a', '10:00', '问题不大')])
  assert.equal(result.phrase, '问题不大')
  assert.equal(result.total, 2)
})
