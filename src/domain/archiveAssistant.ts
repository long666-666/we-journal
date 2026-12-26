// Adapted from 言外's history-question-context, history-context,
// history-event-state and history-score-display. See docs/licenses/yanwai-MIT.txt.
import type { Message } from './types'
import { hasChatText } from './editorialMessages.ts'

export type AssistantRow = {
  id: string
  day: string
  time: string
  sender: 'self' | 'other'
  text: string
}
export type ReviewEvent = {
  day: string
  summary: string
  signals: Array<{
    sender: 'self' | 'other'
    dimension: 0 | 1 | 2 | 3
    positive: number
    negative: number
    sourceIds: string[]
  }>
}

function validDay(day: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(Date.parse(day)) &&
    new Date(day).toISOString().slice(0, 10) === day
}

/** Only temporary aliases leave the browser. Archive timestamps already use the local calendar. */
export function prepareRows(messages: Message[]) {
  const rows: AssistantRow[] = [], sourceIds = new Map<string, string>()
  const seen = new Set<string>()
  let clipped = 0, contact: string | undefined
  const readable = messages.filter(m => m && typeof m.id === 'string' && m.id.trim() &&
    (m.sender === 'self' || m.sender === 'other') && typeof m.text === 'string' && hasChatText(m) &&
    typeof m.at === 'string' && /^\d{4}-\d{2}-\d{2}[T ](?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(m.at) &&
    validDay(m.at.slice(0, 10)))
  readable.sort((a, b) => a.at.replace(' ', 'T').localeCompare(b.at.replace(' ', 'T')))
  for (const m of readable) {
    if (contact !== undefined && contact !== m.contactId) throw Error('请一次只选择一位好友。')
    contact = m.contactId
    if (seen.has(m.id)) continue
    seen.add(m.id)
    let text = m.text.trim()
    if (text.length > 1500) {
      text = text.slice(0, 1499).replace(/[\uD800-\uDBFF]$/u, '') + '…'
      clipped++
    }
    const id = 'm' + (rows.length + 1)
    rows.push({ id, day: m.at.slice(0, 10), time: m.at.slice(11, 16), sender: m.sender, text })
    sourceIds.set(id, m.id)
  }
  return { rows, sourceIds, clipped }
}

function questionWords(text: string) {
  const normalized = text.normalize('NFKC').toLowerCase()
  const words = new Set(normalized.match(/[a-z0-9]{2,}/g) ?? [])
  for (const run of normalized.match(/[\u3400-\u9fff]+/g) ?? []) {
    for (let i = 0; i < run.length - 1; i++) words.add(run.slice(i, i + 2))
  }
  return words
}

const topics = [
  { question: /维系|投入|花心思|付出|兑现|承诺|计划|约定/, content: /帮你|我来|接你|等你|安排|下次|改天|约定|抽空|陪你|周末|订票/ },
  { question: /重视|记挂|关心|欣赏|放心上/, content: /记得|还好吗|身体|生日|考试|面试|恭喜|担心|想你|谢谢/ },
  { question: /理解|支持|安慰|回应/, content: /难过|压力|辛苦|难受|没事|慢慢|听你|理解|帮忙|恭喜/ },
  { question: /主动|发起|谁联系|谁找谁|邀请|邀约/, content: /在吗|来吗|聊聊|怎么样|一起|有空|出来|找你|今晚/ },
  { question: /冲突|修复|吵架|争执|道歉/, content: /对不起|抱歉|生气|别这样|不舒服|算了|和好|解释/ },
]

// Only match requests whose full scope is unambiguous. A question like
// “谁先约我开黑” needs the surrounding conversation, not a count of openers.
export function localQuestion(question: string) {
  const text = question.replace(/[？?。！!，,\s]/g, '')
  if (/^(?:(?:我|对方|我们(?:俩)?|双方)(?:各|分别|总共|一共)?)?(?:发了|发过|有|聊了)(?:多少|几)条(?:消息|信息|聊天记录)?$/.test(text)) return 'count'
  if (/^(?:我们(?:俩)?)?谁(?:更)?(?:常|经常|主动|更主动)?(?:开聊|先开聊|主动开聊|先开口|主动发消息|发起聊天)$/.test(text)) return 'openers'
}

export function localAnswer(kind: 'count' | 'openers', messages:Message[]) {
  const readable = messages.filter(hasChatText).sort((a,b)=>a.at.localeCompare(b.at))
  const days = new Set(readable.map(m=>m.at.slice(0,10))).size
  if (kind === 'count') {
    const self = readable.filter(m=>m.sender==='self').length
    return {answer:'这段时间有 '+days+' 天聊过天，共 '+readable.length+' 条可读消息。我发了 '+self+' 条，对方发了 '+(readable.length-self)+' 条。',
      sourceIds:[] as string[],coverage:'本机统计'}
  }
  const starts=readable.filter((m,i)=>!i || Date.parse(m.at+'Z')-Date.parse(readable[i-1].at+'Z') > 4*3600000)
  const mine=starts.filter(m=>m.sender==='self').length
  return {answer:'我先开口 '+mine+' 次，对方 '+(starts.length-mine)+' 次。按选区首条可读消息和间隔超过 4 小时后的首条计数。',
    sourceIds:starts.slice(-6).map(m=>m.id),coverage:'本机统计 · 最近的开场原话'}
}

// Visit both ends, then the midpoint and progressively smaller intervals.
// Equal-ranking matches and general summaries should cover the whole time span.
function* spread(indices: number[]) {
  if (!indices.length) return
  yield indices[0]
  if (indices.length === 1) return
  yield indices[indices.length - 1]
  for (let parts = 2; parts < 2 * (indices.length - 1); parts *= 2) {
    for (let i = 1; i < parts; i += 2) {
      const lo = Math.floor((i - 1) * (indices.length - 1) / parts)
      const mid = Math.floor(i * (indices.length - 1) / parts)
      if (mid > lo) yield indices[mid]
    }
  }
}

function separated(a: AssistantRow, b: AssistantRow) {
  return Date.parse(b.day + 'T' + b.time + 'Z') - Date.parse(a.day + 'T' + a.time + 'Z') > 2 * 3600000
}

/** Read the question's local neighbourhood, never unrestricted conversation history. */
export function selectContext(rows: AssistantRow[], question: string, previousQuestion = '', pinned: string[] = []): AssistantRow[] {
  const followup = /^(那次|这次|那个|这个|它|那他|那她|那之后|再解释|继续|后来|然后|为什么|你刚才|再说)/.test(question.trim())
  const query = followup ? question + '\n' + previousQuestion : question
  const words = questionWords(query.replace(/最值得记住的事|值得回忆的事|值得记住的事|帮我|我们|整理|这段|时间|聊天|记录|哪些|最近|总结|一下|什么|后来|然后|怎么|有没有|为什么|重要|发生|事情|对方|对话|这次|那次|说了/g, ' '))
  const topic = topics.find(t => t.question.test(query))
  const ranked = new Map<number, number[]>()
  if (words.size || topic) rows.forEach((m, i) => {
    let score = topic?.content.test(m.text) ? 3 : 0
    for (const token of questionWords(m.text)) if (words.has(token)) score++
    if (!score) return
    const bucket = ranked.get(score) ?? []
    bucket.push(i)
    ranked.set(score, bucket)
  })
  if (!ranked.size) ranked.set(0, rows.map((_, i) => i))
  const chosen = new Set<number>()
  let left = 20000
  // A follow-up from a score or a story must include the cited turn even if
  // the question itself only mentions the name of a dimension.
  if (pinned.length) {
    const wanted = new Set(pinned)
    const indices: number[] = []
    for (const [index, row] of rows.entries()) {
      if (!wanted.has(row.id) || row.text.length > left || indices.length >= 500) continue
      indices.push(index)
      left -= row.text.length
    }
    for (const index of indices) chosen.add(index)
    if (indices.length) ranked.set(Infinity, indices)
  }
  for (const rank of [...ranked.keys()].sort((a, b) => b - a)) {
    for (const i of spread(ranked.get(rank)!)) {
      if (chosen.size === 500 || !left) break
      if (rank !== Infinity) {
        if (chosen.has(i) || rows[i].text.length > left) continue
        chosen.add(i)
        left -= rows[i].text.length
      }
      // Grow outwards so a single long message doesn't displace the search hit.
      const directions = new Set([-1, 1])
      for (let n = 1; n <= 16 && directions.size; n++) {
        for (const step of directions) {
          const k = i + n * step, prev = k - step
          if (!rows[k] || separated(rows[Math.min(k, prev)], rows[Math.max(k, prev)]) ||
            (n > 6 && rows[k].sender !== rows[prev].sender)) {
            directions.delete(step)
          } else if (!chosen.has(k)) {
            if (chosen.size === 500 || rows[k].text.length > left) directions.delete(step)
            else { chosen.add(k); left -= rows[k].text.length }
          }
        }
      }
    }
  }
  return [...chosen].sort((a, b) => a - b).map(i => rows[i])
}

/** Unlike retrieval, review visits every readable message once. Prefer a day or session break. */
export function reviewBatches(rows: AssistantRow[]): AssistantRow[][] {
  const batches: AssistantRow[][] = []
  for (let start = 0; start < rows.length;) {
    let end = start, chars = 0, dayBreak = 0, sessionBreak = 0
    while (end < rows.length && end - start < 100 && chars + rows[end].text.length <= 8000) {
      if (end > start) {
        if (rows[end].day !== rows[end - 1].day) dayBreak = end
        else if (separated(rows[end - 1], rows[end])) sessionBreak = end
      }
      chars += rows[end++].text.length
    }
    if (end === start) throw Error('单条消息超过分析范围，请先整理聊天记录。')
    if (end < rows.length && rows[end - 1].day === rows[end].day && !separated(rows[end - 1], rows[end])) {
      end = dayBreak || sessionBreak || end
    }
    batches.push(rows.slice(start, end))
    start = end
  }
  return batches
}

const rounded = (value: number) => Math.round(value * 100) / 100 || 0

/** Equal event weights within a day, equal day weights across the review.
 * Missing dimensions count as zero in the four-way sum, but are shown as unknown.
 * A signed log score describes visible interaction, never a probability. */
export function scoreReview(events: ReviewEvent[], sender: AssistantRow['sender']) {
  const days = new Map<string, { count: number, net: number[] }>()
  const observed = [false, false, false, false]
  for (const e of events) {
    if (!validDay(e.day)) continue
    const day = days.get(e.day) ?? { count: 0, net: [0, 0, 0, 0] }
    day.count++
    days.set(e.day, day)
    const seen = new Set<number>()
    for (const { sender: actor, dimension: d, positive, negative, sourceIds } of e.signals) {
      if (actor !== sender || seen.has(d) || !Number.isInteger(d) || d < 0 || d > 3 ||
        !sourceIds.length || ![positive, negative].every(n => Number.isFinite(n) && n >= 0 && n <= 1) ||
        !(positive || negative)) continue
      seen.add(d)
      observed[d] = true
      day.net[d] += positive - negative
    }
  }
  const dimensions = observed.map((present, d) => present
    ? rounded(100 * [...days.values()].reduce((sum, day) => sum + day.net[d] / day.count, 0) / days.size)
    : null)
  const raw = rounded(dimensions.reduce<number>((sum, n) => sum + (n ?? 0) / 4, 0))
  const score = observed.some(Boolean)
    ? Math.sign(raw) * Math.round(100 * Math.log1p(Math.min(100, Math.abs(raw))) / Math.log1p(100)) || 0
    : null
  return { score, days: days.size, dimensions }
}
