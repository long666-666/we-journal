import { isEditorialMessage } from './editorialMessages'
import type { Message } from './types'

export type TopicId = 'philosophy' | 'game-theory'

type TopicModule = {
  id: TopicId
  name: string
  keywords: readonly string[]
}

export const topics: readonly TopicModule[] = [
  {
    id: 'philosophy',
    name: '哲学思辨',
    keywords: [
      '人生意义', '人生的意义', '生命的意义', '自由意志', '存在主义', '价值观', '伦理困境',
      '道德困境', '电车难题', '决定论', '虚无主义', '斯多葛', '功利主义', '思想实验',
    ],
  },
  {
    id: 'game-theory',
    name: '博弈策略',
    keywords: [
      '博弈论', '囚徒困境', '纳什均衡', '零和博弈', '非零和博弈', '重复博弈', '合作博弈',
      '混合策略', '占优策略', '策略选择', '可信承诺', '信息不对称', '收益矩阵', '机制设计',
    ],
  },
]

const maxKeywords = 32
const maxExamples = 5
const broadTerms = new Set([
  '哲学', '人生', '命运', '意义', '自由', '思考', '话题', '聊天', '博弈', '策略', '游戏',
  '合作', '选择', '谈判', '思想', '关系', '哲学思辨', '博弈策略', 'philosophy', 'game', 'strategy',
])

function clean(value: string) {
  return value.normalize('NFKC').replace(/\s+/gu, ' ').trim()
}

function key(value: string) {
  return clean(value).toLowerCase()
}

/** Keep generated terms small, distinct, and specific enough to be meaningful in literal matches. */
export function normalizeTopicKeywords(input: unknown): string[] {
  if (!Array.isArray(input)) return []
  const unique = new Map<string, string>()
  for (const value of input) {
    if (typeof value !== 'string' || value.length > 120 || /\p{C}/u.test(value)) continue
    const keyword = clean(value).replace(/^[“”"'‘’「」『』]+|[“”"'‘’「」『』]+$/gu, '').trim()
    const normalized = key(keyword)
    if (keyword.length > 40 || !/\p{L}/u.test(keyword) ||
      (keyword.match(/[\p{L}\p{N}]/gu)?.length ?? 0) < 2 ||
      broadTerms.has(normalized) || unique.has(normalized)) continue
    unique.set(normalized, keyword)
    if (unique.size === maxKeywords) break
  }
  return [...unique.values()]
}

function keywordPattern(keyword: string) {
  const literal = key(keyword).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  // Chinese terms can occur inside a clause, while Latin words should not match
  // part of a username or a longer word such as "planarity".
  const latinOrNumber = '[\\p{Script=Latin}\\d_]'
  const left = /^[\p{Script=Latin}\d_]/u.test(keyword) ? '(?<!' + latinOrNumber + ')' : ''
  const right = /[\p{Script=Latin}\d_]$/u.test(keyword) ? '(?!' + latinOrNumber + ')' : ''
  return new RegExp(left + literal + right, 'u')
}

export function topicMetrics(messages: readonly Message[], keywords: readonly string[]) {
  const terms = normalizeTopicKeywords(keywords).map(keyword => ({
    keyword, pattern: keywordPattern(keyword), count: 0,
  }))
  const days = new Set<string>()
  const hits = new Map<string, { message: Message; keywords: string[] }>()
  let nightMessages = 0

  for (const message of messages) {
    if (hits.has(message.id) || !isEditorialMessage(message) || !terms.length) continue
    const text = key(message.text).replace(/https?:\/\/\S+/gu, ' ')
    const matched: string[] = []
    for (const term of terms) {
      if (!term.pattern.test(text)) continue
      term.count++
      matched.push(term.keyword)
    }
    if (!matched.length) continue

    hits.set(message.id, { message, keywords: matched })
    days.add(message.at.slice(0, 10))
    const hour = Number(message.at.slice(11, 13))
    if (hour >= 23 || hour < 5) nightMessages++
  }

  return {
    matchedMessages: hits.size,
    matchedDays: days.size,
    nightMessages,
    nightPercent: hits.size ? Math.round(nightMessages / hits.size * 100) : null,
    topKeywords: terms.filter(term => term.count > 0)
      .sort((a, b) => b.count - a.count || a.keyword.localeCompare(b.keyword, 'zh-CN'))
      .slice(0, 8)
      .map(({ keyword, count }) => ({ keyword, count })),
    examples: [...hits.values()]
      .sort((a, b) => b.message.at.localeCompare(a.message.at))
      .slice(0, maxExamples),
  }
}
