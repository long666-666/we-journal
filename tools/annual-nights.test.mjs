import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createServer } from 'vite'

const vite = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true } })
after(() => vite.close())
const { analyzeAnnualNights } = await vite.ssrLoadModule('/src/domain/annualNights.ts')

function line(at, sender, text, contactId = 'friend') {
  return { id: at, contactId, at: '2026-' + at + ':00', sender, text }
}

test('an overnight exchange stays together and unrelated chats never supply the other side', () => {
  const input = [
    line('02-09T00:04', 'other', '别担心，你可以先把想做的事列下来'),
    line('02-08T23:58', 'self', '其实我很迷茫，不知道毕业以后想做什么'),
    line('02-08T23:58', 'other', '我的论文还没写完', 'b'),
    line('02-09T00:01', 'self', '[图片]', 'b'),
    line('02-09T00:04', 'self', '好', 'b'),
    line('02-09T00:06', 'self', '我想先实习几个月再做决定'),
    line('02-09T00:06', 'other', 'y', 'c'),
    line('02-09T00:07', 'self', '我在找实习机会', 'c'),
  ]
  const result = analyzeAnnualNights(input)
  assert.equal(result.nights, 1)
  assert.equal(result.sessions, 1)
  assert.equal(result.cases.length, 1)
  assert.equal(result.moments.length, 0, 'one story must not be printed twice')
  assert.equal(result.cases[0].from, input[1].at)
  assert.equal(result.cases[0].to, input[5].at)
  assert.equal(result.cases[0].count, 3)
  assert.deepEqual(result.cases[0].evidence, [input[1], input[0], input[5]])
  assert.ok(result.cases[0].themes.includes('人生与选择'))
  assert.deepEqual(result, analyzeAnnualNights([...input].reverse()))
})

test('honours 23:00 and 05:00 boundaries, distinct nights and multiple partners', () => {
  const result = analyzeAnnualNights([
    line('03-01T22:59', 'self', '你准备好毕业答辩了吗'),
    line('03-01T23:00', 'other', '还是有点焦虑'),
    line('03-01T23:01', 'self', '我陪你再演练一遍吧'),
    line('03-01T23:00', 'self', '明天去看海吗', 'b'),
    line('03-01T23:10', 'other', '我已经买好车票了', 'b'),
    line('03-02T04:48', 'self', '其实我一直想写小说'),
    line('03-02T04:59', 'other', '还记得你写的第一个故事吗'),
    line('03-02T05:00', 'self', '那是个关于新生活的故事'),
    line('03-03T04:59', 'self', '看到日出了吗'),
    line('03-03T05:00', 'other', '看到了，日出很美'),
  ])
  assert.equal(result.nights, 1)
  assert.equal(result.sessions, 3)
  assert.equal(result.cases.length, 3)
  for (const story of result.cases) {
    assert.equal(story.count, 2)
    assert.ok(story.evidence.every(m => m.contactId === story.contactId))
    assert.ok(story.evidence.every(m => Number(m.at.slice(11, 13)) < 5 || m.at.slice(11, 13) === '23'))
  }
})

test('a goodnight is counted once per chat, follow-ups require the same author, friend and night', () => {
  const result = analyzeAnnualNights([
    line('05-01T23:53', 'self', '我先睡啦，晚安！'),
    line('05-01T23:54', 'other', '等下，明天几点出发？'),
    line('05-01T23:55', 'self', '嗯嗯'),
    line('05-01T23:56', 'self', '明天七点去火车站', 'b'),
    line('05-02T01:02', 'self', '明天七点去火车站'),
    line('05-03T23:57', 'self', '晚安'),
    line('05-03T23:58', 'self', '晚安啦'),
    line('05-04T00:02', 'self', '对了，明天要带身份证'),
    line('05-04T00:03', 'self', '在你那个蓝色的包里'),
    line('05-04T00:04', 'self', '睡了'),
    line('05-05T04:58', 'self', '晚安'),
    line('05-05T05:01', 'self', '我想到一个很好的做法'),
    line('05-05T23:21', 'other', '晚安'),
    line('05-05T23:22', 'self', '我还要研究一下这个方案'),
    line('05-06T23:44', 'self', '你还记得上次跟我说晚安吗'),
  ])
  assert.equal(result.goodnights, 3)
  assert.equal(result.afterGoodnight, 1)
})

test('representative exchanges outrank busy filler days, preserve original wording and deduplicate quotes', () => {
  const input = [
    ...Array.from({ length: 50 }, (_, i) => line('01-01T17:' + String(i).padStart(2, '0'), i % 2 ? 'other' : 'self', i % 2 ? 'y' : '嗯')),
    line('03-14T13:00', 'other', '早上好'),
    line('03-14T13:01', 'self', '我拿到实习录取通知了！'),
    line('03-14T13:02', 'other', '恭喜！下周我请你吃火锅'),
    line('03-14T14:20', 'self', '我拿到实习录取通知了！'),
    line('03-14T14:21', 'other', '我们去吃火锅吧'),
    line('11-22T19:00', 'self', '那个聊天分析项目终于做出来了'),
    line('11-22T19:03', 'other', '还记得第一次在宿舍画的原型吗'),
  ]
  const result = analyzeAnnualNights(input)
  assert.equal(result.moments.length, 2)
  assert.deepEqual(result.moments.map(s => s.from.slice(5, 7)).sort(), ['03', '11'])
  for (const story of result.moments) {
    assert.ok(story.evidence.some(m => m.text === story.title))
    assert.ok(story.evidence.every(m => input.includes(m)))
    assert.equal(new Set(story.evidence.map(m => m.sender)).size, 2)
  }
})

test('returns honest empty results if exchanges are absent', () => {
  assert.deepEqual(analyzeAnnualNights([]), {
    nights: 0, sessions: 0, goodnights: 0, afterGoodnight: 0, cases: [], moments: [],
  })
})
