import { hasChatText, isEditorialMessage } from './editorialMessages'
import type { Contact, Message } from './types'

export type LanguageWord = { word: string; count: number }
export type LanguageBranch = { label: string; count: number }
export type LanguageEdge = { source: string; target: string; weight: number }
export type InvitationExample = { category: string; outcome: string; source: Message; evidence: Message[] }
export type AnnualInvites = {
  phrase: string
  total: number
  people: number
  categories: LanguageBranch[]
  outcomes: LanguageBranch[]
  examples: InvitationExample[]
}
export type AnnualLanguage = {
  phrase: string
  total: number
  branches: LanguageBranch[]
  example: Message[]
  words: LanguageWord[]
  edges: LanguageEdge[]
  signatures: { contactId: string; word: string; count: number; total: number; sample: Message }[]
  scope: 'self' | 'all'
  exampleLabel: string
  invites: AnnualInvites | null
}

// Different archives (and sometimes different senders) may reuse a local message
// id. Keep all working state on the individual record, never in a map keyed by id.
type Turn = { message: Message; text: string; time: number; phrase: string; invite: string }
const commonWords = new Set((
  '我们 你们 这个 那个 什么 可以 一下 有点 就是 一个 没有 还是 然后 因为 真的 不是 知道 别的 怎么 时候 自己 感觉 现在 已经 他们 她们 这里 那里 的话 这样 那样 可能 应该 比较 还有 需要 但是 所以 一起 一些 东西 事情 ' +
  '我的 你的 他的 她的 它的 今天 明天 昨天 这么 那么 这种 那种 时间 时候 小时 分钟 刚刚 刚才 直接 一点 一次 其实 也是 一样 一直 一般 有个 一下子 再说 来了 现在 以后 之前 什么样 不知道 怎么办 觉得 看看 一会 多少 真的 本来 到底 确实 突然 而且 不过 这边 那边 ' +
  '哈哈 哈哈哈 哈哈哈哈 好的 好的呀 好啊 嗯嗯 好像 我去 流泪 捂脸 破涕为笑 偷笑 呲牙 旺柴 表情 图片 动画表情 微信 收到 消息'
).split(' '))
const segmenter = new Intl.Segmenter('zh-CN', { granularity: 'word' })
const minute = 60_000
const unknown = '未能判断'
const unclear = '未明确'
const noReply = '未见回复'
const compactPhrases = new Set(['来吗','走吗','去吗','吃什么','吃饭吗','下楼吗','上号吗','开黑吗','排位吗','晚安','早安','在吗','有空吗','要不要','等我','我到了'])
const fragments = /^(?:[一二两三四五六七八九十几]+\p{Script=Han}|.个|.份|改成|告诉|跟上|我把|鞋换|给你|给我|占座|好吧|到了|看到|就行|晚上|白天|不用|正在|下来|出来|回来|那天|起来|准备|结束|晚点|慢慢|下次|每次|完了|等一下|有人|其他|一下子|好久|看见|没事|上次|经常|是不是|过来|帮我|好啊|开始|好好|这么多)$/u
// A small, transparent lexicon gives Chinese chats useful topical words
// without inventing arbitrary n-grams. These are terms that can stand alone
// in a report and are also used by the annual topic rules.
const lexicalTerms = new Set((
  '王者荣耀 王者 荣耀 排位 上号 开黑 五排 双排 三排 打野 匹配 游戏 峡谷 英雄 皮肤 食堂 吃饭 吃啥 吃什么 火锅 外卖 拉面 烧烤 奶茶 夜宵 聚餐 旅行 旅游 青岛 青旅 攻略 车票 高铁 机场 出发 论文 考研 考试 课程 作业 项目 代码 面试 实习 工作 人工智能 模型 好感度 回忆册 年度报告 小说 电影 音乐 漫画 书 展览 演出 面包 面试 生日 礼物 朋友 宿舍 高数 问题不大 晚安 早安 来吗'
).split(' '))

function cleanText(text: string) {
  return text.normalize('NFKC').replace(/https?:\/\/\S+/giu, ' ')
    .replace(/[\[【](?:图片|图像|语音(?:消息|通话)?|视频(?:消息|通话)?|动画表情|表情(?:包)?|位置|应用消息|通话|小程序|名片|链接|文件|附件|聊天记录|合并转发|非文本消息|流泪|捂脸|旺柴|偷笑|呲牙|破涕为笑)[\]】]/giu, ' ').trim()
}

function meaningful(token: string) {
  return token.length >= 2 && token.length <= 16 && /\p{L}/u.test(token)
    && !commonWords.has(token) && !/^(?:h+|[哈啊哦嗯嘿呃]+|[a-z]+_\w+|\d+[天年月点时分秒号])$/iu.test(token)
}

function tokensFromText(text: string) {
  const result = new Set<string>()
  for (const part of segmenter.segment(text)) {
    const token = part.segment.toLowerCase()
    if (part.isWordLike && meaningful(token) && !fragments.test(token)
        && !/^[我你他她它们的了着过把给就又都这那其而但和或与也]|[的了着过吗呢吧啊呀啦哦]$/u.test(token)) result.add(token)
  }
  // Keep the complete Chinese expression. Do not manufacture arbitrary
  // n-grams: they turn ordinary text such as “我把鞋换” into a word cloud of
  // misleading pieces (“我把”, “鞋换”, “把鞋”).
  for (const match of text.matchAll(/[\p{Script=Han}]{2,}/gu)) {
    const run = match[0]
    const value = run.toLowerCase()
    for (const term of lexicalTerms) if (term.length > 1 && value.includes(term) && !compactPhrases.has(term)) result.add(term)
    // A short, self-contained expression is useful. Longer sentence-like
    // runs are omitted unless they are a curated invitation. This avoids
    // presenting “等我把鞋换了” or “给你们占座” as a supposed word.
    const hasFunctionWords = /[我你他她它们的了着过把给在是有就又都这那其而但和或与也]/u.test(value)
    const sentenceEnding = /[吗呢吧啊呀啦哦]$/u.test(value)
    if (compactPhrases.has(value) || (value.length <= 6 && !hasFunctionWords && !sentenceEnding && meaningful(value) && !fragments.test(value)
        && ![...result].some(term => value !== term && value.includes(term)))) result.add(value)
  }
  return [...result]
}

// Use complete, recurring utterances instead of substrings cut out of a longer
// word. A phrase like “回来吗” must never inflate the count of “来吗”.
function shortExpression(text: string) {
  const value = text.replace(/[\s，,。.!?？！~～…]+$/u, '').toLowerCase()
  const hasFunctionWords = /[我你他她它们的了着过把给在是有就又都这那其而但和或与也]/u.test(value)
  const sentenceEnding = /[吗呢吧啊呀啦哦]$/u.test(value)
  return value.length <= 8 && /^[\p{L}\p{N}]+$/u.test(value) && meaningful(value)
    && (compactPhrases.has(value) || (!hasFunctionWords && !sentenceEnding)) ? value : ''
}

const activities: [string, RegExp][] = [
  ['开黑', /王者|排位|开黑|上号|打游戏|五排|双排|三排|打野|匹配一把|峡谷|打两把|开一局|缺一|打把|登游戏/u],
  ['吃饭', /吃饭|吃啥|吃什么|去吃|吃不吃|早饭|晚饭|午饭|宵夜|夜宵|火锅|外卖|食堂|拉面|烧烤|聚餐|饭店|餐厅|点菜|干饭/u],
  ['出门', /下楼|出门|见面|集合|门口等|走不走|走吗|出发|老地方|楼下等|出去玩|逛街/u],
  ['其他活动', /自习|图书馆|打球|羽毛球|篮球|打牌|健身|跑步|看电影|电影院|唱歌|KTV|看展|开会/iu],
]
function activity(text: string) {
  const hits = activities.filter(([, pattern]) => pattern.test(text)).map(([name]) => name)
  // “下楼吃饭” gives a purpose as well as a movement. Preserve the purpose.
  const specific = hits.filter(name => name !== '出门')
  if (specific.length > 1) return unknown
  return specific[0] ?? hits[0] ?? ''
}

function invitePhrase(text: string) {
  if (text.length > 40 || /[“”「」『』"<>]|转发|引用|问你|他说|她说/u.test(text)) return ''
  const value = text.replace(/[呀啊嘛呢\s，,。.!?？！~～…]+$/u, '')
  const match = /(要不要来|来不来|来吗|来不|走不走|去不去|走吗|去吗|吃饭吗|吃不吃饭|开黑吗|上号吗|排位吗|下楼吗|双排吗|五排吗|打不打|打吗|玩吗|约吗)$/u.exec(value)
  if (!match) return ''
  const prefix = value.slice(0, match.index)
  if (/^(?:你|你们|咱们)?(?:今天|今晚|待会儿?|等会儿?|明天|现在|晚上|中午|下午|周末)?(?:还|一起|要|也|过)?$/u.test(prefix)) return match[1]
  if (/[，,。!?？！\s]$/u.test(prefix) || (activity(prefix) && !/(?:回|起|出|上|下|进|得|不|能|过去|怎么)$/u.test(prefix))) return match[1]
  return ''
}

function response(text: string) {
  const value = text.replace(/\s+/gu, '')
  if (!value || /[?？]|(?:吗|么|不一定|不知道|再看看|不确定|说不准|看情况)/u.test(value)) return unclear
  if (/(?:改天|下次|晚点|过会儿?|等会儿?|明天再|改到|推迟|改时间|换一天)/u.test(value)) return '改期'
  if (/(?:不来了|不来|不去|不行|没空|来不了|去不了|没时间|不玩|不打|不约|算了吧|没法去|不方便)|^(?:不了|算了|拒绝)/u.test(value)) return '婉拒'
  if (/^(?:好(?:的|呀|啊|嘞|哇|吧)?|行(?:啊|呀)?|可以(?:啊|呀)?|没问题|走(?:吧|起)?|来(?:了|啦|啊|的)?|我来|我去|马上来|这就来|已经上号(?:了)?|上号(?:了)?|上线了|马上上号|到楼下了|我到了|ok+|可以的|等我)(?:[!！。.,，~～]|$)/iu.test(value)) return '答应'
  return unclear
}

function classify(text: string) {
  const category = activity(text)
  if (category === '开黑') return '上号'
  if (category === '出门' || category === '吃饭') return category
  return /^(?:好|行|嗯|哦|哈哈|收到|等我|马上|来了|可以)[呀啊吧呢哦吗！!。.? \s]*$/u.test(text) ? '简短回应' : '其他回复'
}

function branches(labels: string[]): LanguageBranch[] {
  const counts = new Map<string, number>()
  for (const label of labels) counts.set(label, (counts.get(label) ?? 0) + 1)
  return [...counts].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count)
}

// Look only at the same thread, up to four adjacent messages on each side.
// Stop at a new invitation: the next answer must not be counted twice.
function inspectInvite(thread: Turn[], index: number): InvitationExample {
  const source = thread[index]
  let category = activity(source.text)
  let outcome = noReply
  let context = -1, reply = -1, decisive = -1
  for (let j = index - 1; !category && j >= Math.max(0, index - 4); j--) {
    const turn = thread[j]
    if (turn.invite || source.time - turn.time > 10 * minute) break
    category = activity(turn.text)
    if (category) context = j
  }
  for (let j = index + 1; j < Math.min(thread.length, index + 5); j++) {
    const turn = thread[j]
    if (turn.invite || turn.time - source.time > 30 * minute) break
    const isReply = turn.message.sender === 'other'
    const decision = isReply ? response(turn.text) : unclear
    if (isReply) {
      if (reply < 0) { reply = j; outcome = unclear }
      if (decision !== unclear) { outcome = decision; decisive = j }
    }
    // “不了，我在吃饭” describes a reason for declining, not the invitation.
    if (!category && decision !== '婉拒' && decision !== '改期' && !/(?:我在|我正|还在|得先|要先)/u.test(turn.text)) {
      category = activity(turn.text)
      if (category) context = j
    }
    if (decisive >= 0 || (!isReply && /[?？]|吗$/u.test(turn.text))) break
  }
  const indices = [...new Set([index, context, reply, decisive])].filter(i => i >= 0).sort((a, b) => a - b)
  return { category: category || unknown, outcome, source: source.message, evidence: indices.map(i => thread[i].message) }
}

function invitationStudy(groups: Map<string, InvitationExample[]>): AnnualInvites | null {
  // Surface a repeated pattern only when at least one use can be interpreted.
  // Keep unclassified instances in the denominator, including unanswered ones.
  const ranked = [...groups.entries()].map(([phrase, cases]) => ({
    phrase, cases, explained: cases.filter(item => item.category !== unknown).length,
  })).filter(item => item.cases.length >= 2 && item.explained > 0)
    .sort((a, b) => Number(b.phrase === '来吗') - Number(a.phrase === '来吗') || b.explained - a.explained || b.cases.length - a.cases.length)
  if (!ranked.length) return null
  const { phrase, cases } = ranked[0]
  const candidates = cases.filter(item => item.category !== unknown)
  const examples: InvitationExample[] = []
  const score = (item: InvitationExample) =>
    (examples.some(e => e.category === item.category) ? 0 : 8)
    + (examples.some(e => e.source.contactId === item.source.contactId) ? 0 : 3)
    + (examples.some(e => e.outcome === item.outcome) ? 0 : 1)
    + (item.outcome !== unclear && item.outcome !== noReply ? 2 : 0)
    + (item.evidence.length > 1 ? 1 : 0)
  while (examples.length < 4 && candidates.length) {
    const best = candidates.reduce((a, b) => score(a) >= score(b) ? a : b)
    examples.push(best)
    candidates.splice(candidates.indexOf(best), 1)
  }
  return {
    phrase, total: cases.length, people: new Set(cases.map(item => item.source.contactId)).size,
    categories: branches(cases.map(item => item.category)),
    outcomes: branches(cases.map(item => item.outcome)),
    examples,
  }
}

function wordStudy(source: Turn[], groups: Set<string>) {
  const wordCounts = new Map<string, number>()
  const tokens = source.map(turn => {
    const words = tokensFromText(turn.text)
    for (const word of words) wordCounts.set(word, (wordCounts.get(word) ?? 0) + 1)
    return words
  })
  const words = [...wordCounts].filter(([, count]) => count > 1)
    .sort(([a, ac], [b, bc]) => bc - ac || b.length - a.length || a.localeCompare(b, 'zh-CN'))
    .slice(0, 24).map(([word, count]) => ({ word, count }))
  const selected = new Set(words.map(item => item.word))
  const edgeCounts = new Map<string, number>()
  for (const row of tokens) {
    const terms = row.filter(word => selected.has(word)).slice(0, 8).sort()
    for (let i = 0; i < terms.length; i++) for (let j = i + 1; j < terms.length; j++) {
      const key = terms[i] + '\u0000' + terms[j]
      edgeCounts.set(key, (edgeCounts.get(key) ?? 0) + 1)
    }
  }
  const edges = [...edgeCounts].sort((a, b) => b[1] - a[1]).slice(0, 18).map(([key, weight]) => {
    const [source, target] = key.split('\u0000')
    return { source, target, weight }
  })
  // Only count words shared across multiple dates. Comparing one conversation
  // with the whole private corpus prevents a single busy evening winning.
  const hits = new Map<string, Map<string, { count: number; sample: Message; repeated: boolean }>>()
  const ownContacts = new Set<string>()
  for (const [i, terms] of tokens.entries()) {
    const m = source[i].message
    if (groups.has(m.contactId)) continue
    ownContacts.add(m.contactId)
    for (const word of terms) {
      if ((wordCounts.get(word) ?? 0) < 3) continue
      let perContact = hits.get(word)
      if (!perContact) { perContact = new Map(); hits.set(word, perContact) }
      const entry = perContact.get(m.contactId)
      if (entry) {
        entry.count++
        if (entry.sample.at.slice(0, 10) !== m.at.slice(0, 10)) entry.repeated = true
      } else perContact.set(m.contactId, { count: 1, sample: m, repeated: false })
    }
  }
  const shown = new Set<string>()
  const signatures = ownContacts.size < 2 ? [] : [...hits].flatMap(([word, byPerson]) => {
    const total = [...byPerson.values()].reduce((a, b) => a + b.count, 0)
    return [...byPerson].filter(([, e]) => e.repeated && e.count >= 3 && e.count / total >= .75)
      .map(([contactId, e]) => ({ contactId, word, count: e.count, total, sample: e.sample }))
  }).sort((a, b) => b.count - a.count || b.word.length - a.word.length).filter(e => {
    if (shown.has(e.contactId)) return false
    shown.add(e.contactId)
    return true
  }).slice(0, 4)
  return { words, edges, signatures }
}

export function analyzeLanguage(messages: readonly Message[], contacts: readonly Contact[] = []): AnnualLanguage {
  const groups = new Set(contacts.filter(contact => contact.kind === 'group').map(contact => contact.id))
  const threads = new Map<string, Turn[]>()
  const editorial: Turn[] = []
  const seen = new Set<string>()
  const sorted = messages.filter(hasChatText).filter(message => {
    // Keep independent messages even if two people share a local message id.
    const key = [message.contactId, message.id, message.at, message.sender, message.senderName, message.text].join('\u0000')
    if (seen.has(key)) return false
    seen.add(key)
    return true
  }).sort((a, b) => a.at.localeCompare(b.at))
  for (const message of sorted) {
    const text = cleanText(message.text)
    const time = Date.parse(/[zZ]|[+-]\d\d:\d\d$/.test(message.at) ? message.at : message.at + 'Z')
    if (!text || !Number.isFinite(time)) continue
    const turn: Turn = { message, text, time, phrase: shortExpression(text), invite: invitePhrase(text) }
    if (isEditorialMessage(message)) editorial.push(turn)
    // A group response may be addressed to someone else. Keep the vocabulary
    // but do not infer a one-to-one response or invitation from a group.
    if (groups.has(message.contactId)) continue
    const thread = threads.get(message.contactId)
    if (thread) thread.push(turn)
    else threads.set(message.contactId, [turn])
  }

  const own = editorial.filter(turn => turn.message.sender === 'self')
  const scope = own.length >= 3 ? 'self' : 'all'
  const source = scope === 'self' ? own : editorial
  const counts = new Map<string, number>()
  for (const { phrase } of source) if (phrase) counts.set(phrase, (counts.get(phrase) ?? 0) + 1)
  const phrase = [...counts].filter(([, count]) => count >= 2)
    .sort(([a, ac], [b, bc]) => bc - ac || b.length - a.length || a.localeCompare(b, 'zh-CN'))[0]?.[0] ?? ''
  const occurrences = phrase ? source.filter(turn => turn.phrase === phrase) : []
  const replies: string[] = []
  const invitations = new Map<string, InvitationExample[]>()

  for (const thread of threads.values()) {
    // Reverse pass finds the first opposite-speaker message in linear time,
    // even for very long runs of messages sent by one person.
    const next: Partial<Record<Message['sender'], Turn>> = {}
    for (let i = thread.length - 1; i >= 0; i--) {
      const turn = thread[i], sender = turn.message.sender
      if (phrase && turn.phrase === phrase && (scope === 'all' || sender === 'self')) {
        const reply = next[sender === 'self' ? 'other' : 'self']
        replies.push(reply && reply.time - turn.time <= 30 * minute ? classify(reply.text) : noReply)
      }
      next[sender] = turn
      if (turn.invite && sender === 'self') {
        const item = inspectInvite(thread, i)
        const bucket = invitations.get(turn.invite)
        if (bucket) bucket.push(item)
        else invitations.set(turn.invite, [item])
      }
    }
  }
  for (const turn of occurrences) if (groups.has(turn.message.contactId)) replies.push('群聊不判定')
  return {
    phrase, total: occurrences.length, branches: branches(replies),
    example: occurrences.slice(0, 4).map(turn => turn.message),
    ...wordStudy(source, groups), scope, exampleLabel: scope === 'self' ? '本人常用表达' : '对话中的高频表达',
    invites: invitationStudy(invitations),
  }
}
