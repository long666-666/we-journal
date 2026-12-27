import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'

const vite = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true } })
after(() => vite.close())
const { buildAnnualReport } = await vite.ssrLoadModule('/src/domain/annualReport.ts')
const { analyzeLanguage } = await vite.ssrLoadModule('/src/domain/annualLanguage.ts')

const contacts = [{ id: 'a', name: '甲', kind: 'private' }, { id: 'b', name: '乙', kind: 'private' }]
const msg = (id, contactId, at, sender, text) => ({ id, contactId, at, sender, text })
const archive = { contacts, messages: [
  msg('m1', 'a', '2026-01-05T09:00:00', 'self', '来吗'),
  msg('m2', 'a', '2026-01-05T09:01:00', 'other', '下雨了'),
  msg('m3', 'a', '2026-01-05T09:02:00', 'self', '来吗'),
  msg('m4', 'a', '2026-01-05T09:03:00', 'other', '下楼吗'),
  msg('m5', 'a', '2026-01-05T14:10:00', 'other', '晚上吃什么'),
  msg('m6', 'b', '2026-02-03T23:30:00', 'self', '晚安'),
  msg('m7', 'b', '2025-12-31T23:59:59', 'other', '跨年前的旧消息'),
  msg('m8', 'a', '2026-02-03T23:40:00', 'other', '[图片]'),
] }

test('annual report aggregates every distribution in one consistent yearly view', () => {
  const report = buildAnnualReport(archive, '2026')
  assert.equal(report.messages.length, 6, 'other year and media-only placeholders are excluded')
  assert.equal(report.contacts, 2)
  assert.equal(report.activeDays, 2)
  assert.equal(report.month.reduce((a, b) => a + b, 0), 6)
  assert.equal(report.hourly.reduce((a, b) => a + b, 0), 6)
  assert.equal(report.weekdays.reduce((a, b) => a + b, 0), 6)
  assert.equal(report.month[0], 5); assert.equal(report.month[1], 1)
  assert.equal(report.night, 1)
  assert.equal(report.selfMessages, 3); assert.equal(report.otherMessages, 3)
  assert.equal(report.max, 5); assert.equal(report.peak, 4)
  assert.equal(report.timeGrid[0][9], 4)
  assert.equal(report.nights.moments.length, 0, 'a noisy day alone cannot supply a story')
  assert.deepEqual(report.people.map(p => [p.id, p.total, p.activeDays, p.night]), [['a', 5, 1, 0], ['b', 1, 1, 1]])
})

test('conversation starts require a fresh four-hour session, not every speaker switch', () => {
  const report = buildAnnualReport(archive, '2026')
  assert.deepEqual(report.starts, { self: 2, other: 1 })
  assert.deepEqual(report.people[0].starts, { self: 1, other: 1 })
  assert.equal(report.people[0].medianReply, 60)
  assert.deepEqual(report.replies.self, [0, 1, 0, 0, 0, 0])
  assert.deepEqual(report.replies.other, [0, 2, 0, 0, 0, 0])
})

test('report cache is tied to archive identity and can be invalidated with a new archive', () => {
  assert.equal(buildAnnualReport(archive, '2026'), buildAnnualReport(archive, '2026'))
  const changed = { contacts, messages: [...archive.messages, msg('m9', 'b', '2026-02-04T10:00:00', 'self', '新的消息')] }
  const next = buildAnnualReport(changed, '2026')
  assert.notEqual(next, buildAnnualReport(archive, '2026'))
  assert.equal(next.messages.length, 7)
  assert.notEqual(next.fingerprint, buildAnnualReport(archive, '2026').fingerprint)
})

test('language analysis classifies phrases by words and caches tokens without changing results', () => {
  const report = buildAnnualReport(archive, '2026')
  const first = report.language
  const second = analyzeLanguage(report.editorial)
  assert.equal(first.phrase, '来吗'); assert.equal(first.total, 2)
  const counts = Object.fromEntries(first.branches.map(b => [b.label, b.count]))
  assert.equal(counts['其他回复'], 1, '“下雨了” must not be misclassified by the character 下')
  assert.equal(counts['出门'], 1, '“下楼吗” is a real invitation to go out')
  assert.deepEqual(second, first)
})

test('ids, groups, duplicate names, text revisions and same-second turns are handled consistently', () => {
  const sample = {
    contacts: [...contacts.map(p => ({...p, name: '小满'})), { id: 'g', name: '讨论组', kind: 'group' }],
    messages: [
      msg('m1', 'a', '2026-05-01T20:00:00', 'self', '排位上号'),
      msg('m1', 'a', '2026-05-01T20:00:00', 'self', '排位上号'),
      msg('m1', 'b', '2026-05-01T20:01:00', 'other', '吃饭'),
      msg('m2', 'g', '2026-07-04T23:02:00', 'self', '大家周末一起去爬山吗'),
      msg('m3', 'g', '2026-07-04T23:10:00', 'other', '下周再去爬山吧'),
      msg('m4', 'a', '2026-07-04T23:20:00', 'self', '今晚聊一聊吧'),
    ],
  }
  const r = buildAnnualReport(sample, '2026')
  assert.equal(r.duplicates, 1)
  assert.equal(r.sameNames, 1)
  assert.equal(r.messages.length, 5)
  assert.equal(r.directCount, 3)
  assert.equal(r.plans.length, 0)
  assert.equal(r.nights.sessions, 0)
  assert.equal(r.starts.self + r.starts.other, 3)
  assert.equal(new Set(r.people.map(p => p.name)).size, 3)
  const revised = {...sample, messages: sample.messages.map(m => m.id === 'm4' ? {...m, text:'今天要复习啦'} : m)}
  assert.notEqual(r.fingerprint, buildAnnualReport(revised, '2026').fingerprint)
})

test('late-year plans survive thousands of earlier incidental verbs', () => {
  const noisy = Array.from({length: 1500}, (_, i) =>
    msg(String(i), 'a','2026-01-01T09:00:00', 'self', ['今天还回来吗','回来','你吃饭了吗'][i%3]))
  const r = buildAnnualReport({contacts, messages: [...noisy,
    msg('proposal', 'b', '2026-12-23T20:01:00', 'other','明天我请你吃拉面。'),
    msg('reply', 'b', '2026-12-24T15:01:00', 'self','谢谢你请我吃拉面！'),
  ]}, '2026')
  assert.equal(r.plans.length, 1)
  assert.equal(r.plans[0].status, '有成行记录')
  assert.equal(r.plans[0].spanDays, 1)
  assert.equal(r.peak, 0)
  assert.ok(!r.nights.moments.some(m => m.title === '回来'))
})

test('A4 pagination balances short sections without clipping or a stranded final fragment', async () => {
  const { paginate } = await vite.ssrLoadModule('/src/features/annual/pagination.ts')
  const units = [365, 310, 190, 160, 340, 220].map((height,i) => ({ height, startsSection: i % 2 === 0 }))
  const pages = paginate(units, 940)
  assert.equal(pages.length, 2)
  assert.equal(pages[0].start, 0)
  assert.equal(pages[1].end, units.length)
  assert.equal(pages[0].end, pages[1].start)
  for (const p of pages) {
    const size = units.slice(p.start,p.end).reduce((a,u) => a+u.height,0) + (p.end-p.start-1)*p.gap
    assert.ok(size <= 940 && size > 640)
  }
  assert.equal(paginate([{height:40,startsSection:true},{height:45,startsSection:true}],940).length, 1)
  assert.equal(paginate([],940).length,0)
})

