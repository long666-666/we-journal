import { hasChatText, isSystemMessage } from '../../domain/editorialMessages.ts'
import type { Contact, Message } from '../../domain/types'

export type Star = {
  contact: Contact
  count: number
  days: number
  score: number
  first: string
  last: string
  topics: string[]
  monthly: Map<string, number>
  x: number
  y: number
  z: number
}

export type Atlas = { stars: Star[]; months: string[]; totals: number[] }

// A label means that the topic appeared in both conversations with the user.
// It never asserts that the two contacts know each other.
const topics: [string, RegExp][] = [
  ['旅行', /旅行|旅游|出游|攻略|民宿|青旅|车票|机票|高铁|出发|自驾|海边|露营/u],
  ['美食', /吃饭|吃什么|吃啥|外卖|食堂|火锅|拉面|烧烤|奶茶|面包|夜宵|餐厅|咖啡|美食|聚餐|好吃/u],
  ['游戏', /王者荣耀|排位|开黑|上号|打野|游戏|五排|双排|电竞|推塔|开一把|再来一把/u],
  ['读书', /图书馆|小说|本书|读书|借书|看书|书单|书店|阅读/u],
  ['音乐', /音乐|演唱会|歌手|专辑|听歌|首歌|的歌|单曲循环|乐队|吉他|网易云/u],
  ['电影与展览', /电影|观影|影展|展览|看展|美术馆|博物馆|追剧|电视剧/u],
  ['运动', /跑步|散步|健身|羽毛球|足球|篮球|打球|打会儿球|骑行|绕湖|游泳|爬山/u],
  ['学业', /考研|学校|上课|期末|高数|作业|自习|复习|毕业|考试|图书馆|论文|补课/u],
  ['工作', /加班|实习|面试|上班|下班|入职|工作|同事|通勤|招聘|简历/u],
  ['摄影', /照片|拍照|拍了张|拍的|合照|摄影|相机|镜头|晚霞|日落/u],
  ['宠物', /小猫|小狗|只猫|只狗|猫咪|狗狗|养猫|养狗|宠物|猫粮/u],
]

type Counts = {
  contact: Contact
  count: number
  sent: number
  days: Set<number>
  monthly: Map<string, number>
  first: string
  last: string
  hits: number[]
}

function longestStreak(days: Set<number>) {
  let longest = 0
  for (const day of days) {
    if (days.has(day - 1)) continue
    let last = day
    while (days.has(last + 1)) last++
    longest = Math.max(longest, last - day + 1)
  }
  return longest
}

// The seed is derived from identity alone, independent of input order, name and month.
function phaseSeed(id: string) {
  let state = 2166136261
  for (let i = 0; i < id.length; i++) state = Math.imul(state ^ id.charCodeAt(i), 16777619)
  return () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0
    return state / 4294967296
  }
}

// Prefer one of three spiral arms. Nearby candidates compete only with neighbours
// in a local grid, so even a large archive needs no all-pairs layout simulation.
function placeStars(stars: Star[]) {
  const spacing = Math.min(.4, 1.05 / Math.sqrt(stars.length || 1))
  const grid = new Map<number, Star[]>()
  const stride = Math.ceil(4 / spacing) + 4
  const cell = (x: number, y: number) => x * stride + y
  for (const [index, star] of stars.entries()) {
    const random = phaseSeed(star.contact.id)
    const arm = Math.floor(random() * 3)
    const jitter = (random() - .5) * .33
    const rank = stars.length > 1 ? index / (stars.length - 1) : .5
    const spread = stars.length <= 8 ? .48 : .24
    const base = .32 + .63 * ((1 - star.score) * (1 - spread) + rank * spread)
    let best = -1
    let bestKey = 0
    for (let attempt = 0; attempt < 15; attempt++) {
      const offset = Math.floor(attempt / 3)
      const r = Math.min(.95, Math.max(.32, base + (random() - .5) * offset * .055))
      const a = 4.6 * Math.sqrt(r) + ((arm + attempt) % 3) * Math.PI * 2 / 3
        + jitter + (offset % 2 ? -1 : 1) * offset * .105
      const x = r * Math.cos(a), y = r * Math.sin(a)
      const gx = Math.floor(x / spacing), gy = Math.floor(y / spacing)
      let distance = spacing ** 2
      for (let i = gx - 1; i <= gx + 1; i++) {
        for (let j = gy - 1; j <= gy + 1; j++) {
          const bucket = grid.get(cell(i, j))
          if (bucket) for (const p of bucket) distance = Math.min(distance, (p.x - x) ** 2 + (p.y - y) ** 2)
        }
      }
      if (distance > best) {
        best = distance
        bestKey = cell(gx, gy)
        star.x = x
        star.y = y
      }
      if (distance >= spacing ** 2) break
    }
    star.z = (random() - .5) * .18
    const occupants = grid.get(bestKey)
    if (occupants) occupants.push(star)
    else grid.set(bestKey, [star])
  }
}

export function buildAtlas(contacts: readonly Contact[], messages: readonly Message[]): Atlas {
  const rows = new Map<string, Counts>()
  for (const contact of contacts) {
    if (contact.kind !== 'private') continue
    rows.set(contact.id, {
      contact, count: 0, sent: 0, days: new Set(), monthly: new Map(),
      first: '', last: '', hits: topics.map(() => 0),
    })
  }
  const dayIndex = new Map<string, number>()
  const monthlyTotals = new Map<string, number>()
  let first = '', last = ''
  let maxCount = 100, maxDays = 30, maxStreak = 7
  for (const message of messages) {
    const row = rows.get(message.contactId)
    if (!row || !message.text.trim() || isSystemMessage(message)) continue
    const day = message.at.slice(0, 10)
    let ordinal = dayIndex.get(day)
    if (ordinal === undefined) {
      const stamp = Date.parse(day + 'T00:00:00Z')
      if (!Number.isFinite(stamp) || new Date(stamp).toISOString().slice(0, 10) !== day) continue
      ordinal = stamp / 86400000
      dayIndex.set(day, ordinal)
    }
    const month = day.slice(0, 7)
    if (!first || month < first) first = month
    if (month > last) last = month
    if (!row.first || day < row.first) row.first = day
    if (day > row.last) row.last = day
    row.count++
    if (message.sender === 'self') row.sent++
    row.days.add(ordinal)
    row.monthly.set(month, (row.monthly.get(month) ?? 0) + 1)
    monthlyTotals.set(month, (monthlyTotals.get(month) ?? 0) + 1)
    maxCount = Math.max(maxCount, row.count)
    maxDays = Math.max(maxDays, row.days.size)
    if (!hasChatText(message)) continue
    const text = message.text.replace(/https?:\/\/\S+/giu, ' ')
    for (let i = 0; i < topics.length; i++) if (topics[i][1].test(text)) row.hits[i]++
  }
  const months: string[] = []
  if (first) {
    let year = Number(first.slice(0, 4)), month = Number(first.slice(5))
    while (true) {
      const key = String(year).padStart(4, '0') + '-' + String(month).padStart(2, '0')
      if (key > last) break
      months.push(key)
      if (++month === 13) { month = 1; year++ }
    }
  }
  const summaries = Array.from(rows.values(), row => {
    const streak = longestStreak(row.days)
    maxStreak = Math.max(maxStreak, streak)
    return { row, streak }
  })
  const stars: Star[] = summaries.map(({ row, streak }) => {
    const balance = row.count ? 2 * Math.min(row.sent, row.count - row.sent) / row.count : 0
    const score = (.44 * Math.log1p(row.count) / Math.log1p(maxCount)
      + .34 * Math.log1p(row.days.size) / Math.log1p(maxDays)
      + .22 * Math.log1p(streak) / Math.log1p(maxStreak)) * (.82 + .18 * balance)
    return {
      contact: row.contact, count: row.count, days: row.days.size, first: row.first, last: row.last,
      monthly: row.monthly, score: Math.min(1, score), x: 0, y: 0, z: 0,
      topics: row.hits.map((count, i) => ({ label: topics[i][0], count }))
        .filter(t => t.count >= 2).sort((a, b) => b.count - a.count).map(t => t.label),
    }
  })
  stars.sort((a, b) => b.score - a.score || (a.contact.id < b.contact.id ? -1 : a.contact.id > b.contact.id ? 1 : 0))
  placeStars(stars)
  return { stars, months, totals: months.map(month => monthlyTotals.get(month) ?? 0) }
}
