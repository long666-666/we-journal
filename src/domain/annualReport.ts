import type { Archive, Contact, Message } from './types'
import { hasChatText, isEditorialMessage } from './editorialMessages'
import { analyzeLanguage } from './annualLanguage'
import { analyzeAnnualPlans } from './annualPlans'
import { analyzeAnnualNights } from './annualNights'

const DAY = 86_400_000
const topicRules: [string, RegExp][] = [
  ['电子游戏', /王者|排位|上号|开黑|打野|五排|游戏|英雄|匹配|双排|峡谷|皮肤碎片/u],
  ['学业与工作', /考试|考研|作业|课程|上课|实习|项目|面试|工作|论文|答辩|汇报/u],
  ['餐饮', /吃饭|吃啥|火锅|外卖|食堂|拉面|面包|奶茶|饭店|餐厅|烧烤|炒饭/u],
  ['出行', /旅行|旅游|车票|出发|青旅|高铁|机场|攻略|机票|酒店/u],
  ['文艺娱乐', /小说|电影|音乐|漫画|读书|看书|展览|演出|追剧|乐队/u],
  ['人生思考', /未来|人生|意义|孤独|压力|想不明白|理想|迷茫|焦虑/u],
  ['日常生活', /起床|睡觉|晚安|宿舍|天气|快递|洗衣|下楼|回家/u],
]
export type AnnualPerson = {
  id: string; name: string; kind: Contact['kind']; total: number; activeDays: number; night: number
  months: number[]; self: number; starts: { self: number; other: number }; medianReply: number | null
}
export type AnnualTopic = { label: string; count: number; months: number[]; terms: string[] }
export type AnnualReportData = ReturnType<typeof computeAnnualReport>
const zeros = (n: number) => Array<number>(n).fill(0)
function hashText(text: string, hash = 2_166_136_261) {
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16_777_619) >>> 0
  return hash
}

// IDs are scoped to a conversation. Keep legitimate repeats, including identical
// messages sent twice in one second with different IDs. Never merge by nickname.
function selectYear(archive: Archive, year: string) {
  const messages: Message[] = []
  const seen = new Map<string, Message>()
  let duplicates = 0
  for (const m of archive.messages) {
    if (!m.at.startsWith(year + '-') || !hasChatText(m)) continue
    const key = m.contactId + '\u0000' + m.id
    const previous = seen.get(key)
    if (previous && previous.at === m.at && previous.sender === m.sender && previous.text === m.text && previous.senderName === m.senderName) {
      duplicates++
      continue
    }
    seen.set(key, m)
    messages.push(m)
  }
  // A stable sort preserves the order of turns that share a timestamp.
  return { messages: messages.sort((a, b) => a.at.localeCompare(b.at)), duplicates }
}

function computeAnnualReport(archive: Archive, year: string) {
  const start = Date.UTC(Number(year), 0, 1)
  const monthOffset = Array.from({ length: 13 }, (_, i) => (Date.UTC(Number(year), i, 1) - start) / DAY)
  const firstWeekday = (new Date(start).getUTCDay() + 6) % 7
  const month = zeros(12), byNight = zeros(12), daily = zeros(monthOffset[12]), hourly = zeros(24), weekdays = zeros(7)
  const timeGrid = Array.from({ length: 7 }, () => zeros(24))
  const topicStats = topicRules.map(([label]) => ({ label, count: 0, months: zeros(12), terms: new Map<string, number>() }))
  const contactMap = new Map(archive.contacts.map(contact => [contact.id, contact]))
  const details = new Map<string, AnnualPerson & { last?: Message; lastTime?: number; replies: number[] }>()
  const starts = { self: 0, other: 0 }
  const replies = { self: zeros(6), other: zeros(6) }
  const { messages, duplicates } = selectYear(archive, year)
  const editorial: Message[] = [], direct: Message[] = []
  let textLength = 0, night = 0, selfMessages = 0, otherMessages = 0, hash = hashText('annual-v3:' + year)
  let reunion: { before: Message; after: Message; days: number } | undefined

  for (const message of messages) {
    const { at, sender, contactId } = message
    const m = Number(at.slice(5, 7)) - 1
    const hour = Number(at.slice(11, 13))
    const day = monthOffset[m] + Number(at.slice(8, 10)) - 1
    const weekday = (firstWeekday + day) % 7
    month[m]++; daily[day]++; hourly[hour]++; weekdays[weekday]++; timeGrid[weekday][hour]++
    const late = hour >= 23 || hour < 5
    if (late) { night++; byNight[m]++ }
    if (sender === 'self') selfMessages++
    else otherMessages++
    textLength += message.text.length
    hash = hashText(message.text, hashText(at + contactId + sender + message.id, hash))

    let p = details.get(contactId)
    if (!p) {
      const person = contactMap.get(contactId)
      p = { id: contactId, name: person?.name || '未命名', kind: person?.kind ?? 'private', total: 0,
        activeDays: 0, night: 0, months: zeros(12), self: 0, starts: { self: 0, other: 0 }, replies: [], medianReply: null }
      details.set(contactId, p)
    }
    if (p.last?.at.slice(0, 10) !== at.slice(0, 10)) p.activeDays++
    p.total++; p.months[m]++
    if (sender === 'self') p.self++
    if (late) p.night++
    if (p.kind === 'private') {
      direct.push(message)
      const timestamp = Date.parse(at + 'Z')
      const gap = timestamp - (p.lastTime ?? timestamp)
      if (!p.last || gap > 4 * 3_600_000) {
        p.starts[sender]++; starts[sender]++
        if (p.last && gap >= 7 * DAY && (!reunion || Math.floor(gap / DAY) > reunion.days) && isEditorialMessage(message) && message.text.trim().length > 1) {
          reunion = { before: p.last, after: message, days: Math.floor(gap / DAY) }
        }
      } else if (p.last.sender !== sender) {
        p.replies.push(gap / 1000)
        const bucket = gap < 60_000 ? 0 : gap < 3 * 60_000 ? 1 : gap < 10 * 60_000 ? 2
          : gap < 30 * 60_000 ? 3 : gap < 60 * 60_000 ? 4 : 5
        replies[sender][bucket]++
      }
      p.lastTime = timestamp
    }
    p.last = message
    if (!isEditorialMessage(message)) continue
    editorial.push(message)
    for (const [i, [, pattern]] of topicRules.entries()) {
      const term = message.text.match(pattern)?.[0]
      if (!term) continue
      const topic = topicStats[i]
      topic.count++; topic.months[m]++
      topic.terms.set(term, (topic.terms.get(term) ?? 0) + 1)
    }
  }

  const byName = new Map<string, string[]>()
  for (const p of details.values()) {
    const ids = byName.get(p.name) ?? []
    ids.push(p.id)
    byName.set(p.name, ids)
  }
  const repeated = [...byName.values()].filter(ids => ids.length > 1)
  for (const ids of repeated) ids.sort()
  const people: AnnualPerson[] = [...details.values()].map(({ replies, last, lastTime, ...p }) => {
    const ids = byName.get(p.name)!
    if (ids.length > 1) p.name += ' · ' + (ids.indexOf(p.id) + 1)
    if (p.kind === 'group') p.name += '（群）'
    if (replies.length) {
      replies.sort((a, b) => a - b)
      p.medianReply = (replies[Math.floor(replies.length / 2)] + replies[Math.floor((replies.length - 1) / 2)]) / 2
    }
    hash = hashText(p.name + p.kind, hash)
    return p
  }).sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, 'zh-CN'))
  const topics: AnnualTopic[] = topicStats.filter(t => t.count).map(t => ({
    ...t, terms: [...t.terms].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([word]) => word),
  })).sort((a, b) => b.count - a.count)
  const max = Math.max(0, ...daily)
  const plans = analyzeAnnualPlans(direct)
  const nights = analyzeAnnualNights(direct)
  const language = analyzeLanguage(messages, archive.contacts)
  return {
    year, messages, editorial, people, contacts: people.length, directCount: direct.length,
    month, byNight, daily, max, peak: max ? daily.indexOf(max) : -1, first: messages[0], last: messages.at(-1),
    textLength, hourly, weekdays, timeGrid, starts, replies, night, plans, nights, topics, reunion, language,
    activeDays: daily.filter(Boolean).length, selfMessages, otherMessages, duplicates, sameNames: repeated.length,
    fingerprint: hash.toString(16).padStart(8, '0'),
  }
}

const reportCache = new WeakMap<Archive, Map<string, AnnualReportData>>()
export type AnnualView = ReturnType<typeof annualView>
const rendered = new WeakMap<AnnualReportData, Omit<AnnualReportData, 'messages' | 'editorial'> & { messageCount: number }>()
export function annualView(archive: Archive, year: string) {
  const report = buildAnnualReport(archive, year)
  const found = rendered.get(report)
  if (found) return found
  const { messages, editorial, ...data } = report
  const view = { ...data, messageCount: messages.length }
  rendered.set(report, view)
  return view
}

export function buildAnnualReport(archive: Archive, year: string) {
  const selected = /^(?:19[7-9]\d|[2-9]\d{3})$/.test(year) ? year : String(new Date().getFullYear())
  let byYear = reportCache.get(archive)
  if (!byYear) { byYear = new Map(); reportCache.set(archive, byYear) }
  const cached = byYear.get(selected)
  if (cached) return cached
  const report = computeAnnualReport(archive, selected)
  byYear.set(selected, report)
  return report
}
