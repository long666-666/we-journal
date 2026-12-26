import assert from 'node:assert/strict'
import { test } from 'node:test'
import { localAnswer, localQuestion, prepareRows, reviewBatches, scoreReview, selectContext } from '../src/domain/archiveAssistant.ts'

const message = (id, at, text, sender = 'self') => ({ id, contactId: 'demo', at, sender, text })
const day = '2026-05-04'

test('local count and opener answers filter media and point to real source IDs', () => {
  const chats = [
    message('f',day+'T15:05:01','明天见。','other'),
    message('a',day+'T07:05:00','在吗？'),
    message('b',day+'T11:05:00','好','other'),
    message('c',day+'T13:05:00','[图片]'),
  ]
  assert.equal(localQuestion('我们各发了多少条消息？'),'count')
  assert.equal(localQuestion('谁更常开聊？'),'openers')
  assert.equal(localQuestion('我们谁先约的青岛旅行？'),undefined)
  assert.match(localAnswer('count',chats).answer,/共 3 条可读消息。我发了 1 条，对方发了 2 条/)
  assert.deepEqual(localAnswer('openers',chats).sourceIds,['a','f'])
})

test('an overview prompt still covers distant days if just one chat includes generic words', () => {
  const {rows}=prepareRows(['去青岛吗','这可是值得记住的事','开始查票了'].map((text,i)=>
    message(String(i),'2026-05-0'+(i+1)+'T08:59',text)))
  assert.deepEqual(selectContext(rows,'帮我整理这段时间最值得记住的事。'),rows)
})

test('only one friend’s readable messages become chronological, reversible aliases', () => {
  const first = message('private-a', day + 'T09:02:17', '来吗')
  const { rows, sourceIds, clipped } = prepareRows([
    message('private-b', day + 'T09:03:01', '好', 'other'), first, { ...first },
    message('file', day + 'T09:03', '[语音]'), message('void', day + 'T09:04', '你撤回了一条消息'),
    message('invalid', '2026-02-29T09:04', '无效日期'),
    message('long', day + 'T09:05', '字'.repeat(1498) + '🌙结束'),
  ])
  assert.deepEqual(rows[0], { id:'m1', day, time:'09:02', text:'来吗', sender:'self' })
  assert.equal(rows[1].text, '好')
  assert.deepEqual([...sourceIds], [['m1','private-a'],['m2','private-b'],['m3','long']])
  assert.equal(clipped, 1)
  assert.equal(rows[2].text, '字'.repeat(1498) + '…')
  assert.throws(() => prepareRows([first, { ...first, contactId:'unrelated' }]), /一位好友/)
})

test('a follow-up retains the earlier topic and nearby replies without leaking into a new topic', () => {
  const { rows } = prepareRows([
    message('a', day + 'T08:59', '来吗'),
    message('b', day + 'T09:01', '王者排位？', 'other'),
    message('c', day + 'T09:02', '我玩牛魔'),
    message('d', day + 'T12:30', '青岛的票没了', 'other'),
  ])
  const ids = (question, previous) => selectContext(rows, question, previous).map(m => m.id)
  assert.deepEqual(ids('王者'), ['m1','m2','m3'])
  assert.deepEqual(ids('后来呢？', '王者'), ['m1','m2','m3'])
  assert.deepEqual(ids('青岛', '王者'), ['m4'])
  assert.deepEqual(selectContext(rows, '青岛', '', ['m2']).map(m=>m.id), ['m1','m2','m3','m4'])
  assert.deepEqual(ids('整理这段聊天'), ['m1','m2','m3','m4'])
})

test('long selections are sampled for questions but covered exactly once for scoring', () => {
  const messages = Array.from({ length:10001 }, (_, i) => message(String(i),
    new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString().slice(0,19),
    i % 16 ? '短消息' : '测试'.repeat(710), i % 2 ? 'self' : 'other'))
  const { rows } = prepareRows(messages)
  const context = selectContext(rows, '整理这段聊天')
  assert.equal(context[0], rows[0])
  assert.equal(context.at(-1), rows.at(-1))
  assert.ok(context.length <= 500 && context.reduce((n, m) => n + m.text.length, 0) <= 20000)
  const batches = reviewBatches(rows)
  assert.ok(batches.length > 100)
  assert.ok(batches.every(batch => batch.length && batch.length <= 100 &&
    batch.reduce((n, m) => n + m.text.length, 0) <= 8000))
  assert.deepEqual(batches.flat().map(m => m.id), rows.map(m => m.id))
  assert.deepEqual(reviewBatches([]), [])
})

test('scores average events within each day before averaging days, with a signed display scale', () => {
  const signal = (sender, dimension, positive, negative, id) =>
    ({ sender, dimension, positive, negative, sourceIds:[id] })
  const events = [
    { day, signals:[signal('self',0,1,0,'m1'), signal('other',1,0,1,'m2')] },
    { day, signals:[signal('self',0,0.6,0.2,'m3')] },
    { day:'2026-05-05', signals:[signal('self',0,0.1,0,'m4'),signal('other',1,0,0.3,'m5')] },
  ]
  // The daily means are +70 and +10, respectively −50 and −30. Four equal
  // weights give raw totals ±10, which the original display scale maps to ±52.
  assert.deepEqual(scoreReview(events, 'self'), { score:52, days:2, dimensions:[40,null,null,null] })
  assert.deepEqual(scoreReview(events, 'other'), { score:-52, days:2, dimensions:[null,-40,null,null] })
})

test('missing or unreferenced signals do not imply a neutral score', () => {
  const signal = {sender:'self', dimension:2, positive:0.5, negative:0.5, sourceIds:['m1']}
  assert.equal(scoreReview([], 'self').score, null)
  assert.equal(scoreReview([{day,signals:[signal]}], 'other').score, null)
  assert.equal(scoreReview([{day,signals:[{...signal,sourceIds:[]}]}], 'self').score, null)
  assert.deepEqual(scoreReview([{day,signals:[signal]}], 'self'), {
    score:0, days:1, dimensions:[null,null,0,null],
  })
})
