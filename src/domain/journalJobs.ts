import { AnalysisError, messagePayload, portraitPayload, type ContactEvent, type DateRange, type PortraitHint } from './contactEvents'
import type { Contact, Message } from './types'
import type { WorkEstimate } from './workEstimate'

export type JournalSelection = { eventId: string; mode: 'image' | 'text'; title?: string }

export type JournalJob = {
  id: string
  status: 'uploading' | 'queued' | 'running' | 'awaiting_selection' | 'completed' | 'partial' | 'failed' | 'cancelled'
  contact: { id: string; name: string }
  range: DateRange
  phase?: string | null
  completed?: number
  total?: number
  received: number
  expectedMessages?: number | null
  review?: boolean
  maxEvents?: number
  candidateLimit?: number
  candidateCount?: number
  /** Only returned by the job detail while the selection is open. */
  candidates?: ContactEvent[]
  error?: string | null
  createdAt?: string
  updatedAt?: string
  result?: { draft: unknown; events: ContactEvent[]; eventLimit?: number; selection?: JournalSelection[] } | null
}

export type JournalJobOptions = {
  fingerprint: string; direction: string; workflow: string | null
  estimate?:WorkEstimate; productionEstimate?:WorkEstimate; startedAt?:number; confirmedAt?:number
}

const endpoint = '/api/journal/jobs'
const optionsKey = (id: string) => 'wejourney.journal-job.' + id

export function readJournalJobOptions(id: string): JournalJobOptions | undefined {
  try {
    const value = JSON.parse(localStorage.getItem(optionsKey(id)) ?? 'null')
    if (value && typeof value.fingerprint === 'string' && typeof value.direction === 'string' &&
      (value.workflow === null || typeof value.workflow === 'string')) return value
  } catch {
    // Tasks remain available from the server if browser storage is unavailable.
  }
}

export function saveJournalJobOptions(id: string, options: JournalJobOptions) {
  try { localStorage.setItem(optionsKey(id), JSON.stringify(options)) } catch {
    // The reader keeps a copy for the current page.
  }
}

async function request<T>(path: string, signal: AbortSignal, method = 'GET', body?: string): Promise<T> {
  let response: Response
  try {
    response = await fetch(endpoint + path, {
      method, signal, cache: 'no-store',
      ...(body ? { body, headers: { 'Content-Type': 'application/json' } } : {}),
    })
  } catch {
    signal.throwIfAborted()
    throw new AnalysisError('连接本地生成服务失败。请确认 wejourney 正在运行后再试。', 0)
  }
  const value = await response.json().catch(() => null)
  signal.throwIfAborted()
  if (response.status === 404 && path === '/review') {
    throw new AnalysisError('当前本地服务还不支持选材清单，请重启新版 wejourney 后重试。', 404)
  }
  if (response.status === 404 && !path.startsWith('/')) {
    throw new AnalysisError('当前服务未加载后台生成接口。请重启 wejourney 后刷新。', 404)
  }
  if (!response.ok || !value) {
    throw new AnalysisError(typeof value?.error === 'string' ? value.error : '无法读取生成任务状态，请重试。', response.status)
  }
  return value as T
}

export const listJournalJobs = (contactId: string | undefined, signal: AbortSignal) =>
  request<{ jobs: JournalJob[] }>(contactId === undefined ? '' : '?contactId=' + encodeURIComponent(contactId), signal)

export const readJournalJob = (id: string, signal: AbortSignal) =>
  request<JournalJob>('/' + id, signal)

export const createJournalJob = (contact: Contact, range: DateRange, expectedMessages: number, signal: AbortSignal,
  portraitMemories?: readonly PortraitHint[], review = false, reuseEvents?: readonly ContactEvent[]) =>
  // A dedicated route prevents older servers silently writing an entire book.
  request<JournalJob>(review ? '/review' : '', signal, 'POST', JSON.stringify({
    contact: { id: contact.id, name: contact.name }, range, expectedMessages, ...portraitPayload(portraitMemories),
    ...(review === true && reuseEvents?.length ? {
      reuseEvents: reuseEvents.map(({ id, title, summary, category, status, sourceIds }) =>
        ({ id, title, summary, category, status, sourceIds })),
    } : {}),
  }))

export const confirmJournalSelection = (id: string, selection: readonly JournalSelection[], signal: AbortSignal) =>
  request<JournalJob>('/' + id + '/confirm', signal, 'POST', JSON.stringify({ selection }))

export const changeJournalJob = (id: string, action: 'retry' | 'cancel', signal: AbortSignal) =>
  request<JournalJob>('/' + id + '/' + action, signal, 'POST', '{}')

export async function submitJournalMessages(
  job: JournalJob, messages: Message[], signal: AbortSignal, onProgress: (job: JournalJob) => void,
) {
  if (job.received > messages.length || (job.expectedMessages != null && job.expectedMessages !== messages.length)) {
    throw new Error('所选聊天已变化。请取消此任务，再用当前档案生成。')
  }
  let offset = job.received
  const encoder = new TextEncoder()
  while (offset < messages.length) {
    signal.throwIfAborted()
    const candidates = messagePayload(messages.slice(offset, offset + 500))
    const encoded: string[] = []
    let size = 0
    for (const message of candidates) {
      const row = JSON.stringify(message)
      const bytes = encoder.encode(row).byteLength + 1
      if (size + bytes > 4_000_000 && encoded.length) break
      encoded.push(row)
      size += bytes
    }
    const updated = await request<JournalJob>('/' + job.id + '/messages', signal, 'PUT',
      `{"offset":${offset},"messages":[${encoded.join(',')}]}`)
    if (updated.received <= offset) throw new Error('导入进度未更新，请重试。')
    offset = updated.received
    onProgress(updated)
    if (updated.status !== 'uploading') return updated
  }
  return request<JournalJob>('/' + job.id + '/start', signal, 'POST', JSON.stringify({ expectedMessages: messages.length }))
}

export const journalJobPending = (job: JournalJob) => job.status === 'queued' || job.status === 'running'

export function journalJobLabel(job: JournalJob) {
  const phase = job.phase === 'merge' ? '合并跨块事件' : job.phase === 'draft' ? '写成回忆册' : '分块分析聊天'
  switch (job.status) {
    case 'uploading': return job.expectedMessages == null ? `已准备 ${job.received.toLocaleString('zh-CN')} 条聊天` :
      `准备聊天 ${job.received.toLocaleString('zh-CN')} / ${job.expectedMessages.toLocaleString('zh-CN')} 条`
    case 'queued': return '已排队，等待后台处理'
    case 'awaiting_selection': return `已找到 ${job.candidateCount ?? job.candidates?.length ?? 0} 件候选故事，等待选择`
    case 'running': return job.total ? `${phase} ${job.completed ?? 0} / ${job.total}` : phase
    case 'completed': return '文字初稿已完成'
    case 'partial': return '任务中断，已保存处理进度'
    case 'failed': return '生成任务暂停'
    case 'cancelled': return '生成任务已取消'
  }
}
