import { isEditorialMessage, isSystemMessage } from './editorialMessages'
import type { Message } from './types'

const minuteMs = 60_000
const hourMs = 60 * minuteMs
const dayMs = 24 * hourMs
const startGapMs = 4 * hourMs
const maximumReplyGapMs = dayMs
const reconnectGapDays = 60
const commonWords = new Set(['我们', '你们', '这个', '那个', '什么', '可以', '一下', '有点', '就是', '一个', '没有', '还是', '然后', '因为', '真的', '不是', '知道', '别的'])
const segmenter = new Intl.Segmenter('zh-CN', { granularity: 'word' })

export interface ContactGap {
  days: number
  before: string
  after: string
  sourceId: string
  beforeSourceId: string
}

function medianMinutes(values: number[]) {
  if (!values.length) return null
  values.sort((a, b) => a - b)
  const lower = values[Math.floor((values.length - 1) / 2)]
  const upper = values[Math.floor(values.length / 2)]
  return Math.round((lower + upper) / (2 * minuteMs) * 10) / 10
}

function tallyWords(message: Message, counts: Map<string, number>) {
  if (!isEditorialMessage(message)) return
  const content = message.text.replace(/https?:\/\/\S+/giu, ' ')
  for (const { segment, isWordLike } of segmenter.segment(content)) {
    const word = segment.toLowerCase()
    if (!isWordLike || word.length < 2 || word.length > 16 || !/\p{L}/u.test(word) || commonWords.has(word)) continue
    counts.set(word, (counts.get(word) ?? 0) + 1)
  }
}

export function contactMetrics(messages: readonly Message[]) {
  const sorted = [...messages].sort((a, b) => a.at.localeCompare(b.at))
  const interactions = { self: 0, other: 0 }
  const starts = { self: 0, other: 0 }
  const replies: Record<Message['sender'], number[]> = { self: [], other: [] }
  const days = new Map<string, { first: Message; last: Message }>()
  const wordCounts = new Map<string, number>()
  let previous: { message: Message; timestamp: number } | undefined
  let firstAt = ''
  let lastAt = ''
  let nightCount = 0

  for (const message of sorted) {
    if (isSystemMessage(message)) continue
    // Archive timestamps already use one calendar. Treat the stored wall time as UTC for
    // differences so the viewer's time zone and daylight saving do not affect this analysis.
    const timestamp = Date.parse(message.at + 'Z')
    if (!Number.isFinite(timestamp)) continue
    const day = message.at.slice(0, 10)
    const existingDay = days.get(day)
    if (existingDay) existingDay.last = message
    else days.set(day, { first: message, last: message })
    firstAt ||= message.at
    lastAt = message.at

    interactions[message.sender]++
    const hour = Number(message.at.slice(11, 13))
    if (hour >= 23 || hour < 5) nightCount++
    const difference = previous ? timestamp - previous.timestamp : 0
    if (!previous || difference > startGapMs) starts[message.sender]++
    if (previous && previous.message.sender !== message.sender && difference <= maximumReplyGapMs) {
      replies[message.sender].push(difference)
    }
    previous = { message, timestamp }
    tallyWords(message, wordCounts)
  }

  const dates = [...days.keys()]
  let runLength = 0
  let peak = 0
  let start = 0
  let end = 0
  let streakSourceId: string | undefined
  let longestGap: ContactGap | null = null
  const reconnects: ContactGap[] = []

  for (const [index, date] of dates.entries()) {
    const current = Date.parse(date)
    const previousDay = dates[index - 1]
    const gapDays = previousDay ? (current - Date.parse(previousDay)) / dayMs : 0
    runLength = gapDays === 1 ? runLength + 1 : 1
    if (runLength > peak) {
      const startDay = dates[index - runLength + 1]
      peak = runLength
      start = Date.parse(startDay)
      end = current
      streakSourceId = days.get(startDay)?.first.id
    }
    if (gapDays > 1) {
      const before = days.get(previousDay)!.last
      const after = days.get(date)!.first
      const event: ContactGap = { days: gapDays, before: previousDay, after: date, sourceId: after.id, beforeSourceId: before.id }
      if (!longestGap || event.days > longestGap.days) longestGap = event
      if (gapDays > reconnectGapDays) reconnects.push(event)
    }
  }

  const words = [...wordCounts].filter(([, count]) => count > 1)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-CN'))
    .slice(0, 3).map(([word]) => word)
  const interactionCount = interactions.self + interactions.other

  return {
    count: messages.length,
    activeDays: days.size,
    span: dates.length ? (Date.parse(dates[dates.length - 1]) - Date.parse(dates[0])) / dayMs + 1 : 0,
    peak, start, end, streakSourceId, words, firstAt, lastAt,
    selfMessages: interactions.self,
    otherMessages: interactions.other,
    selfStarts: starts.self,
    otherStarts: starts.other,
    selfMedianReplyMinutes: medianMinutes(replies.self),
    otherMedianReplyMinutes: medianMinutes(replies.other),
    nightPercent: interactionCount ? Math.round(nightCount * 100 / interactionCount) : null,
    longestGap,
    reconnects,
  }
}

export type ContactMetrics = ReturnType<typeof contactMetrics>
