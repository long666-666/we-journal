import { formatDay } from './archive'
import { isSystemMessage } from './editorialMessages'
import type { Contact, Message } from './types'

export type DateRange = { start: string; end: string }
/** A private task snapshot. The reader selects the friend's enabled memories. */
export type PortraitHint = {
  kind: string
  subject: 'self' | 'other' | 'both'
  title: string
  description: string
  status: string
  first: string
  last: string
  locked: boolean
}

// Never send the full archive object (evidence, names, source IDs or UI state).
export function portraitPayload(memories?: readonly PortraitHint[]) {
  if (!memories?.length) return {}
  return { portraitMemories: memories.map(({ kind, subject, title, description, status, first, last, locked }) =>
    ({ kind, subject, title, description, status, first, last, locked })) }
}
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

const storageKey = (contactId: string, version = 3) => 'wejourney.contact-events.v' + version + '.' + contactId
const historyLimit = 16
const historySizeLimit = 180_000

function readAnalysis(value: unknown): ContactAnalysis | undefined {
  if (!object(value) || typeof value.fingerprint !== 'string' || !object(value.range) ||
    typeof value.range.start !== 'string' || !dayPattern.test(value.range.start) ||
    typeof value.range.end !== 'string' || !dayPattern.test(value.range.end) || value.range.start > value.range.end ||
    !Array.isArray(value.events) || !value.events.every(isEvent)) return undefined
  const events = value.events.map(({ id, title, summary, category, status, sourceIds }) =>
    ({ id, title, summary, category, status, sourceIds: [...new Set(sourceIds)] }))
  return { range: { start: value.range.start, end: value.range.end }, fingerprint: value.fingerprint, events,
    ...(typeof value.eventLimit === 'number' && Number.isSafeInteger(value.eventLimit) && value.eventLimit > 0
      ? { eventLimit: value.eventLimit } : {}) }
}

function savedValue(key: string): unknown {
  try { return JSON.parse(localStorage.getItem(key) ?? 'null') } catch { return undefined }
}

/** Saved selections, newest first. The latest record also powers the legacy read API. */
export function readContactAnalyses(contactId: string): ContactAnalysis[] {
  const value = savedValue(storageKey(contactId))
  if (Array.isArray(value)) {
    const records = value.slice(0, historyLimit).flatMap(item => readAnalysis(item) ?? [])
    if (records.length) return records
  }
  const previous = readAnalysis(savedValue(storageKey(contactId, 2))) ?? readAnalysis(savedValue(storageKey(contactId, 1)))
  return previous ? [previous] : []
}

export function readContactAnalysis(contactId: string): ContactAnalysis | undefined {
  return readContactAnalyses(contactId)[0]
}

export function contactAnalysisRangeKey({ start, end }: DateRange) {
  return start + '/' + end
}

export function saveContactAnalysis(contactId: string, result: ContactAnalysis) {
  const latest = readAnalysis(result)
  if (!latest) return false
  const key = storageKey(contactId)
  const range = contactAnalysisRangeKey(latest.range)
  const history = [latest, ...readContactAnalyses(contactId).filter(entry =>
    contactAnalysisRangeKey(entry.range) !== range || entry.fingerprint !== latest.fingerprint ||
    entry.eventLimit !== latest.eventLimit)]
    .slice(0, historyLimit)
  // Images and messages are intentionally left in their existing stores.
  // Cap per-contact history and preserve the recent selections when quota is tight.
  while (history.length) {
    const serialized = JSON.stringify(history)
    if (serialized.length <= historySizeLimit) {
      try {
        localStorage.setItem(key, serialized)
        for (const version of [1, 2]) {
          try { localStorage.removeItem(storageKey(contactId, version)) } catch { /* Read-only legacy storage. */ }
        }
        return true
      } catch { /* Retry once fewer old records need space. */ }
    }
    history.pop()
  }
  return false
}

export function findContactAnalysis(contactId: string, range: DateRange, messages: Message[], eventLimit?: number) {
  const fingerprint = analysisFingerprint(messages)
  const key = contactAnalysisRangeKey(range)
  return readContactAnalyses(contactId).find(saved =>
    contactAnalysisRangeKey(saved.range) === key && saved.fingerprint === fingerprint &&
    (eventLimit === undefined || saved.eventLimit === eventLimit))
}

/** Group stable event IDs or identical citation sets without joining stories that merely share one quote. */
export function indexContactEvents(records: readonly (readonly ContactEvent[])[]) {
  const groups: { event: ContactEvent; ids: Set<string>; citationKeys: Set<string> }[] = []
  for (const events of records) {
    for (const event of events) {
      const key = JSON.stringify([...new Set(event.sourceIds)].sort())
      const matching = groups.filter(group => group.ids.has(event.id) || group.citationKeys.has(key))
      const group = matching[0]
      if (!group) {
        groups.push({ event, ids: new Set([event.id]), citationKeys: new Set([key]) })
        continue
      }
      group.ids.add(event.id)
      group.citationKeys.add(key)
      for (const duplicate of matching.slice(1)) {
        duplicate.ids.forEach(id => group.ids.add(id))
        duplicate.citationKeys.forEach(citations => group.citationKeys.add(citations))
        groups.splice(groups.indexOf(duplicate), 1)
      }
    }
  }
  return groups.map(({ event, ids }) => ({
    event: { ...event, sourceIds: [...new Set(event.sourceIds)] },
    aliases: [...ids],
  }))
}

// Include past event IDs so a renamed or rediscovered story is shown as already in the book.
export function collectedEventIds(contactId: string, chapters: readonly { eventIds?: readonly string[] }[],
  candidates: readonly ContactEvent[]) {
  const collected = new Set(chapters.flatMap(section => section.eventIds ?? []))
  if (!collected.size || !candidates.length) return collected
  const history = readContactAnalyses(contactId)
  for (const { aliases } of indexContactEvents([candidates, ...history.map(item => item.events)])) {
    if (aliases.some(id => collected.has(id))) aliases.forEach(id => collected.add(id))
  }
  return collected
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

export async function readGenerationPlan(signal: AbortSignal) {
  const response = await fetch('/api/settings/generation', { signal, cache: 'no-store' })
  const value: unknown = await response.json().catch(() => null)
  const limits:Record<string,unknown> = response.ok && object(value) && object(value.limits) ? value.limits : {}
  const limit = limits.maxEvents, concurrency = limits.imageConcurrency
  return {maxEvents:typeof limit === 'number' && Number.isSafeInteger(limit) && limit > 0 ? limit : undefined,
    imageConcurrency:typeof concurrency === 'number' && Number.isSafeInteger(concurrency) && concurrency > 0 ? concurrency : 3}
}

export async function readGenerationEventLimit(signal: AbortSignal) {
  return (await readGenerationPlan(signal)).maxEvents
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
  contact: Contact, messages: Message[], range: DateRange, signal: AbortSignal, portraitMemories?: readonly PortraitHint[],
): Promise<ContactAnalysis> {
  if (!messages.length) throw new AnalysisError('所选日期没有可分析的聊天，请换一段时间。', 400)
  const response = await fetch('/api/contact-events', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ contact: { id: contact.id, name: contact.name }, messages: messagePayload(messages),
      ...portraitPayload(portraitMemories) }),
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
