import { formatDay } from './archive'
import { isSystemMessage } from './editorialMessages'
import type { Contact, Message } from './types'

export type DateRange = { start: string; end: string }
export type ContactEventCategory = 'plan' | 'deep_talk' | 'favor' | 'ordinary'
export type ContactEventStatus = 'discussed' | 'postponed' | 'happened' | 'unclear'
export type ContactEvent = {
  id: string
  title: string
  summary: string
  category: ContactEventCategory
  status: ContactEventStatus
  sourceIds: string[]
}
export type ContactAnalysis = {
  range: DateRange
  fingerprint: string
  events: ContactEvent[]
  eventLimit?: number
}

const categories: ReadonlySet<unknown> = new Set(['plan', 'deep_talk', 'favor', 'ordinary'])
const statuses: ReadonlySet<unknown> = new Set(['discussed', 'postponed', 'happened', 'unclear'])
const dayPattern = /^\d{4}-\d{2}-\d{2}$/

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isEvent(value: unknown): value is ContactEvent {
  return object(value) && typeof value.id === 'string' && !!value.id &&
    typeof value.title === 'string' && !!value.title && typeof value.summary === 'string' &&
    categories.has(value.category) && statuses.has(value.status) &&
    Array.isArray(value.sourceIds) && value.sourceIds.length > 0 &&
    value.sourceIds.every(id => typeof id === 'string' && !!id)
}

const storageKey = (contactId: string) => 'wejourney.contact-events.v2.' + contactId

export function readContactAnalysis(contactId: string): ContactAnalysis | undefined {
  try {
    const raw = localStorage.getItem(storageKey(contactId))
    if (!raw) return undefined
    const value: unknown = JSON.parse(raw)
    if (!object(value) || typeof value.fingerprint !== 'string' || !object(value.range) ||
      typeof value.range.start !== 'string' || !dayPattern.test(value.range.start) ||
      typeof value.range.end !== 'string' || !dayPattern.test(value.range.end) ||
      !Array.isArray(value.events) || !value.events.every(isEvent)) return undefined
    return { range: { start: value.range.start, end: value.range.end }, fingerprint: value.fingerprint, events: value.events,
      ...(typeof value.eventLimit === 'number' && Number.isSafeInteger(value.eventLimit) && value.eventLimit > 0
        ? { eventLimit: value.eventLimit } : {}) }
  } catch {
    return undefined
  }
}

export function saveContactAnalysis(contactId: string, result: ContactAnalysis) {
  try {
    localStorage.setItem(storageKey(contactId), JSON.stringify(result))
    return true
  } catch {
    return false
  }
}

export function analysisMessages(messages: Message[], range: DateRange) {
  return messages.filter(message => {
    const day = formatDay(message.at)
    return day >= range.start && day <= range.end && !isSystemMessage(message)
  })
}

export function analysisFingerprint(messages: Message[]) {
  // Archive merging preserves each ID's payload. Order-independent hashing of the
  // selected IDs also detects messages imported later within a previously analyzed range.
  let hash = 2166136261
  for (const id of messages.map(message => message.id).sort()) {
    for (const character of id) hash = Math.imul(hash ^ character.codePointAt(0)!, 16777619)
    hash = Math.imul(hash ^ 0x110000, 16777619)
  }
  return messages.length + ':' + (hash >>> 0).toString(36)
}

export function reuseContactAnalysis(
  cached: ContactAnalysis | undefined,
  messages: Message[],
  range: DateRange,
  eventLimit?: number,
) {
  return cached?.range.start === range.start && cached.range.end === range.end &&
    (eventLimit === undefined || cached.eventLimit === eventLimit) &&
    cached.fingerprint === analysisFingerprint(messages) ? cached : undefined
}

export async function readGenerationEventLimit(signal: AbortSignal) {
  const response = await fetch('/api/settings/generation', { signal, cache: 'no-store' })
  const value: unknown = await response.json().catch(() => null)
  const limit = object(value) && object(value.limits) ? value.limits.maxEvents : undefined
  return response.ok && typeof limit === 'number' && Number.isSafeInteger(limit) && limit > 0 ? limit : undefined
}

export class AnalysisError extends Error {
  constructor(message: string, public status: number) {
    super(message)
  }
}

export function messagePayload(messages: Message[]) {
  return messages.map(({ id, at, sender, text }) => ({ id, at, sender, text }))
}

export function journalEvidence(messages: Message[], cited: ReadonlySet<string>) {
  const ordered = [...messages].sort((a, b) => a.at.localeCompare(b.at))
  const included = new Set<Message>()
  for (const [index, message] of ordered.entries()) {
    if (!cited.has(message.id)) continue
    included.add(message)
    for (const neighbor of ordered.slice(Math.max(0, index - 2), index + 3)) {
      if (Math.abs(Date.parse(neighbor.at) - Date.parse(message.at)) <= 30 * 60_000) included.add(neighbor)
    }
  }
  return messagePayload(ordered.filter(message => included.has(message)).map(message => cited.has(message.id) ? message : {
    ...message, text: Array.from(message.text).slice(0, 300).join(''),
  }))
}

export async function requestContactAnalysis(
  contact: Contact, messages: Message[], range: DateRange, signal: AbortSignal,
): Promise<ContactAnalysis> {
  if (!messages.length) throw new AnalysisError('所选日期没有可分析的聊天，请换一段时间。', 400)
  const response = await fetch('/api/contact-events', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ contact: { id: contact.id, name: contact.name }, messages: messagePayload(messages) }),
    signal,
  }).catch((error: unknown) => {
    if (signal.aborted) throw error
    throw new AnalysisError('连接本地分析服务失败。请确认 wejourney 预览正在运行后再试。', 0)
  })
  const result: unknown = await response.json().catch(() => null)
  if (response.status === 404 || response.status === 405 || (response.ok && result === null)) {
    throw new AnalysisError('当前预览未加载聊天分析接口。请重新启动 wejourney 后刷新页面。', response.status)
  }
  if (!response.ok) {
    const detail = object(result) && typeof result.error === 'string' ? result.error : `本地分析服务返回错误（HTTP ${response.status}）。`
    throw new AnalysisError(detail, response.status)
  }
  const allowed = new Set(messages.map(message => message.id))
  if (!object(result) || !Array.isArray(result.events) || !result.events.every(event =>
    isEvent(event) && event.sourceIds.every(id => allowed.has(id)))) {
    throw new Error('模型返回的事件或原话编号无效，请重试。')
  }
  return { range, fingerprint: analysisFingerprint(messages), events: result.events,
    ...(typeof result.eventLimit === 'number' && Number.isSafeInteger(result.eventLimit) && result.eventLimit > 0
      ? { eventLimit: result.eventLimit } : {}) }
}

export const demoContactEvents: ContactEvent[] = [
  {
    id: 'demo-qingdao', title: '一直没出发的青岛之旅',
    summary: '从五一到暑假，青旅和车次反复被翻出来。后来他们先去了校门口那家青岛海鲜。',
    category: 'plan', status: 'postponed',
    sourceIds: ['ayuan-20250312', 'ayuan-20260316', 'ayuan-20260718', 'ayuan-20260912'],
  },
  {
    id: 'demo-late-night', title: '填到一半的报名表',
    summary: '阿远在凌晨说自己突然不想考研，两个人聊到，拿掉别人的期待后自己还想做什么。',
    category: 'deep_talk', status: 'happened',
    sourceIds: ['ayuan-2026-07-21-01:20', 'ayuan-2026-07-21-01:22'],
  },
]
