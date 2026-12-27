import { hasChatText, isEditorialMessage } from './editorialMessages'
import type { Message } from './types'

export type AnnualStory = {
  id: string
  contactId: string
  title: string
  from: string
  to: string
  count: number
  evidence: Message[]
  themes: string[]
}

const HOUR = 3_600_000
const DAY = 24 * HOUR
// The archive already stores local wall-clock strings. Use UTC arithmetic to
// avoid making the report depend on the time zone of the device printing it.
const nightOf = (time: number) => {
  const hour = Math.floor(time / HOUR) % 24
  return hour >= 23 || hour < 5 ? Math.floor((time - 5 * HOUR) / DAY) : null
}

const signOff = /^(?:那|好吧|好的|好啦|行吧|行|嗯|我|也|真|真的|先|要|得|去|准备|差不多|大家)*(?:晚安|睡[了啦咯喽]|睡觉[了啦咯喽]?|明天再说)(?:了|啊|呀|吧|哦|啦|咯|哈|晚安|明天见|明早见|明天再聊|明天再说|你也早点睡)*$/iu
const routine = /^(?:早[呀啊上好安]?|晚上好|中午好|睡了吗|在吗|干嘛|干啥|来了|回来|知道啦|没问题|都行|没啥|笑死我了|拜拜|再见|明天见|你也[是好]?|早点休息|早点睡|晚安安|[哈啊嗯哦嗷嘿嘻好行有对是欸诶哇啦呀]+|[owhkxy]+)$/iu
// Topics name observable phrases only. A quotation, not a generated guess
// about someone's feelings, is the title shown in the paper.
const signals: [string, RegExp, number][] = [
  ['人生与选择', /人生|活着|意义|价值观|迷茫|理想|梦想|以后想|未来|后悔|选择|决定要|想成为什么|想过怎样/u, 6],
  ['烦恼与支持', /焦虑|失眠|压力|孤独|想哭|崩溃|难过|害怕|难受|不开心|委屈|我会陪|我陪你|愿意听|有我在|慢慢来|别担心|撑不住/u, 5],
  ['关系与告别', /分别|告别|分手|在一起了|表白|喜欢你|想你了|和好|结婚|好久不见|舍不得|最后一次|谢谢你一直/u, 5],
  ['学业与工作', /录取|上岸|面试|实习|考研|保研|毕业|答辩|换工作|辞职|拿到.{0,5}offer|入职|转专业|拿到奖|考试成绩/iu, 4],
  ['创作与项目', /作品|论文|创作|原型|项目|算法|开发|上线|发布|做出来了|终于做完|写完了/u, 3],
  ['出发与相聚', /旅行|旅游|看海|演唱会|音乐节|机票|车票|出发|高铁|登机|接你|见面|聚会|聚餐|请你吃|火锅|毕业照/u, 3],
  ['阅读与观影', /小说|读完|看完|这本书|电影|纪录片|片尾|结局|剧情/u, 2],
  ['游戏与组队', /王者|排位|五排|打野|上分|开黑|上号|逆风翻盘|连胜/u, 2],
]

type Turn = {
  message: Message
  time: number
  night: number | null
  farewell: boolean
  size: number
  weight: number
  topics: string[]
}
type Candidate = { story: AnnualStory; score: number; key: string }

function describe(message: Message, time: number): Turn {
  const text = message.text.trim()
  const words = text.replace(/https?:\/\/\S+/giu, '').replace(/[\p{P}\p{S}\s]/gu, '')
  const farewell = words.length <= 30 && (signOff.test(words) || /^晚安(?:你也)?早点睡[啊哦吧啦]?$/u.test(words))
  const topics: string[] = []
  let weight = 0
  const usable = !farewell && words.length >= 2 && words.length <= 420
    && !routine.test(words) && isEditorialMessage(message)
    && !/^(?:[\[{]<|[<{][\s\S]+[>}]$|(?:转发|合并转发|聊天记录)[:：])/u.test(text)
  if (usable) {
    for (const [label, pattern, bonus] of signals) {
      if (!pattern.test(text)) continue
      topics.push(label)
      weight = Math.max(weight, bonus)
    }
    // Reward concrete details and contrast, without letting a long pasted
    // paragraph outweigh an exchange of short, specific sentences.
    weight += Math.min(4, words.length / 5)
    if (/第一次|终于|还记得|没想到|其实|后来|如果|因为|决定|一直想|那时候|从来没有|总算|还好有你/u.test(text)) weight += 2
    if (words.length > 96) weight *= .65
  }
  return { message, time, night: nightOf(time), farewell, size: usable ? words.length : 0, weight, topics }
}

// Inspect adjacent substantive replies, not unrelated messages from the
// same calendar day. The linked excerpt is always drawn from one contact.
function extract(turns: Turn[], id: string, night: boolean): Candidate | null {
  let score = 0, index = -1
  for (let i = 1; i < turns.length; i++) {
    const a = turns[i - 1], b = turns[i]
    if (a.message.sender === b.message.sender || b.time - a.time > HOUR / 2) continue
    if (Math.max(a.size, b.size) < 5 || Math.min(a.size, b.size) < 2) continue
    const common = a.topics.some(topic => b.topics.includes(topic))
    const pair = a.weight + b.weight + (common ? 2 : 0)
    if (pair > score) { score = pair; index = i }
  }
  if (index < 0 || score < 6) return null
  const left = turns[index - 1], right = turns[index]
  const anchor = left.weight >= right.weight ? left : right
  const selected = [left, right]
  if (index > 1 && left.time - turns[index - 2].time <= 10 * 60_000) selected.unshift(turns[index - 2])
  if (index + 1 < turns.length && turns[index + 1].time - right.time <= 10 * 60_000) selected.push(turns[index + 1])
  const themes = [...new Set([...anchor.topics, ...left.topics, ...right.topics])].slice(0, 3)
  const text = anchor.message.text.trim().replace(/\s+/gu, ' ')
  const title = Array.from(text)
  const story: AnnualStory = {
    id,
    contactId: anchor.message.contactId,
    title: title.length > 26 ? title.slice(0, 25).join('') + '…' : text,
    from: turns[0].message.at,
    to: turns[turns.length - 1].message.at,
    count: turns.length,
    evidence: selected.map(item => item.message),
    themes,
  }
  const reflection = night && themes.some(topic => ['人生与选择', '烦恼与支持', '关系与告别'].includes(topic))
  return {
    story,
    score: score + Math.min(turns.length, 8) / 4 + (reflection ? 3 : 0),
    key: text.replace(/[\p{P}\p{S}\s]/gu, '').toLowerCase(),
  }
}

// Diversity affects only the shortlist, never nights or conversation counts.
// The best candidate gets first pick. Subsequent picks favour new months,
// people and topics even if a single chat produced many strong exchanges.
function shortlist(pool: Candidate[], limit: number, ids: Set<string>, quotes: Set<string>) {
  const selected: AnnualStory[] = []
  const months = new Set<string>(), people = new Set<string>(), topics = new Set<string>()
  while (selected.length < limit) {
    let best: Candidate | undefined, high = -Infinity
    for (const item of pool) {
      const { story, key } = item
      if (ids.has(story.id) || quotes.has(key)) continue
      const adjusted = item.score - (months.has(story.from.slice(0, 7)) ? 5 : 0)
        - (people.has(story.contactId) ? 3 : 0) - (topics.has(story.themes[0]) ? 3 : 0)
      if (adjusted > high || (adjusted === high && best && story.from < best.story.from)) {
        high = adjusted
        best = item
      }
    }
    if (!best) break
    const { story, key } = best
    selected.push(story)
    ids.add(story.id)
    quotes.add(key)
    months.add(story.from.slice(0, 7))
    people.add(story.contactId)
    if (story.themes[0]) topics.add(story.themes[0])
  }
  return selected
}

export function analyzeAnnualNights(messages: readonly Message[]) {
  const byContact = new Map<string, Message[]>()
  for (const message of messages) {
    if (!hasChatText(message)) continue
    const list = byContact.get(message.contactId)
    if (list) list.push(message)
    else byContact.set(message.contactId, [message])
  }
  const nights = new Set<number>()
  const late: Candidate[] = [], all: Candidate[] = []
  let sessions = 0, afterGoodnight = 0, goodnights = 0
  let reprise: { signOff: Message; bridge?: Message; next: Message; minutes: number } | undefined
  for (const [contactId, list] of byContact) {
    list.sort((a, b) => a.at < b.at ? -1 : a.at > b.at ? 1 : 0)
    let first: Message | undefined, previous = -Infinity
    let content: Turn[] = [], overnight: Turn[] = []
    let night: number | null = null, farewell: Turn | undefined, continued = false
    const sessionId = () => JSON.stringify([contactId, first?.at, first?.id])
    function closeNight() {
      if (farewell) goodnights++
      if (continued) afterGoodnight++
      if (night !== null && overnight.some(item => item.message.sender === 'self')
        && overnight.some(item => item.message.sender === 'other')) {
        nights.add(night)
        sessions++
        const item = extract(overnight, sessionId(), true)
        if (item) late.push(item)
      }
      farewell = undefined
      continued = false
      overnight = []
    }
    function closeSession() {
      if (content.length >= 2) {
        const item = extract(content, sessionId(), false)
        if (item) all.push(item)
      }
      content = []
    }
    for (const message of list) {
      const time = Date.parse(message.at + 'Z')
      if (!Number.isFinite(time)) continue
      const turn = describe(message, time)
      const fresh = time - previous > HOUR
      if (night !== null && (fresh || turn.night !== night)) closeNight()
      if (fresh) { closeSession(); first = message }
      previous = time
      night = turn.night
      if (turn.size) content.push(turn)
      if (night === null) continue
      if (turn.size) overnight.push(turn)
      if (message.sender !== 'self') continue
      if (turn.farewell) farewell ??= turn
      else if (farewell && turn.size && !continued) {
        const minutes = Math.floor((time - farewell.time) / 60_000)
        const other = overnight.at(-2)
        const bridge = other && other.message.sender === 'other' && other.time >= farewell.time ? other.message : undefined
        if (!reprise || Number(!!bridge) > Number(!!reprise.bridge)
          || (!!bridge === !!reprise.bridge && minutes > reprise.minutes)) {
          reprise = { signOff: farewell.message, bridge, next: message, minutes }
        }
        continued = true
      }
    }
    if (night !== null) closeNight()
    closeSession()
  }
  const ids = new Set<string>(), quotes = new Set<string>()
  const cases = shortlist(late, 6, ids, quotes)
  const moments = shortlist(all, 12, ids, quotes)
  return { nights: nights.size, sessions, afterGoodnight, goodnights, cases, moments, ...(reprise && { reprise }) }
}
