import type { JournalSection } from '../features/journal/draft'

export type StoryVisualStep = 'prompt' | 'image' | 'layout'
export type StoryVisualChapter = {
  id: string
  aliases?: string[]
  sourceSectionId?: string
  title: string
  status: 'queued' | 'running' | 'completed' | 'skipped' | 'failed' | 'cancelled'
  step?: StoryVisualStep
  summary?: string
  error?: string
  hasPrompt?: boolean
  hasImage?: boolean
  prompt?: string
  updatedAt?: string
}

export type StoryVisualJob = {
  id: string
  recoveredFrom?: string
  contactId: string
  bookTitle?: string
  status: 'queued' | 'running' | 'completed' | 'partial' | 'failed' | 'cancelled'
  completed: number
  skipped?: number
  total: number
  failed: number
  createdAt: string
  updatedAt: string
  sections: StoryVisualChapter[]
}

const endpoint = '/api/journal/visual-jobs'
export const visualStepLabels: Record<StoryVisualStep, string> = {
  prompt: '提炼故事场景',
  image: '生成插画',
  layout: '识别旧版式',
}

async function request<T>(path: string, signal: AbortSignal, body?: object): Promise<T> {
  const response = await fetch(endpoint + path, {
    signal, cache: 'no-store',
    ...(body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
  })
  const result = await response.json().catch(() => null)
  signal.throwIfAborted()
  if (!response.ok || !result) throw new Error(response.status === 404
    ? '找不到配图任务。若刚更新应用，请重新启动本地预览。'
    : typeof result?.error === 'string' ? result.error : '无法读取配图任务，请稍后重试。')
  return result as T
}

export const listStoryVisualJobs = (contactId: string | undefined, signal: AbortSignal) =>
  request<{ jobs: StoryVisualJob[] }>(contactId === undefined ? '' : '?contactId=' + encodeURIComponent(contactId), signal)

// A notification only invalidates the cached snapshot. Keep the reader's
// periodic refresh for previous server versions and jobs leased by another process.
export function subscribeStoryVisualJobs(contactId: string | undefined, onChange: () => void): () => void {
  if (typeof EventSource === 'undefined') return () => {}
  try {
    const filter = contactId === undefined ? '' : '?contactId=' + encodeURIComponent(contactId)
    const events = new EventSource(endpoint + '/events' + filter)
    events.onmessage = onChange
    return () => {
      events.onmessage = null
      events.close()
    }
  } catch {
    return () => {}
  }
}

export const readStoryVisualJob = (id: string, signal: AbortSignal) =>
  request<StoryVisualJob>('/' + encodeURIComponent(id), signal)

export const createStoryVisualJob = (
  contactId: string, bookTitle: string, direction: string, sections: JournalSection[], signal: AbortSignal,
  characterContext = '', force = false, sectionContexts?: readonly string[],
  sectionReferences?: readonly (string | undefined)[],
) => {
  let portraitReference: string | undefined
  const referenceSectionIds: string[] = []
  for (const [index, section] of sections.entries()) {
    const reference = sectionReferences?.[index]
    if (!reference) continue
    if (portraitReference && reference !== portraitReference) {
      return Promise.reject(new Error('每批配图只能使用同一张确认过的人物参考图。'))
    }
    portraitReference = reference
    referenceSectionIds.push(section.id)
  }
  return request<StoryVisualJob>(portraitReference ? '/with-portrait' : '', signal, {
    contactId, bookTitle, direction, characterContext: characterContext.trim().slice(0, 1000), force,
    ...(portraitReference && { portraitReference, referenceSectionIds }),
    sections: sections.map(({ id, title, entries, accentText }, index) => ({
      id, title: title.trim() || '未命名章节', accentText,
      ...(sectionContexts && { characterContext: sectionContexts[index]?.trim().slice(0, 1000) ?? '' }),
      entries: entries.map(({ text }) => ({ text: text.trim().slice(0, 900) })).filter(({ text }) => text).slice(0, 6),
    })),
  })
}

export const changeStoryVisualJob = (id: string, action: 'retry' | 'cancel', signal: AbortSignal) =>
  request<StoryVisualJob>('/' + encodeURIComponent(id) + '/' + action, signal, {})

export type VisualChapterAsset = { image: unknown; layout: unknown; kind?: undefined } |
  { kind: 'object'; image: unknown; objectPlacement: 'side' | 'inline'; scene?: boolean }

export const readVisualChapter = (jobId: string, sectionId: string, signal: AbortSignal) =>
  request<VisualChapterAsset>('/' + encodeURIComponent(jobId) + '/chapters/' + encodeURIComponent(sectionId), signal)

export const isVisualJobActive = ({ status }: StoryVisualJob) => status === 'queued' || status === 'running'

export function visualQueueSummary(job: StoryVisualJob) {
  if (!isVisualJobActive(job)) return ''
  const active = job.sections.filter(section => section.status === 'running')
  const images = active.filter(section => section.step === 'image').length
  const queued = job.sections.filter(section => section.status === 'queued').length
  return ' · ' + active.length + ' 章处理中（' + images + ' 章生图中） · ' + queued + ' 章排队'
}

export const visualJobStateLabel: Record<StoryVisualJob['status'], string> = {
  queued: '配图已排队', running: '后台配图中', completed: '配图任务已完成',
  partial: '部分章节配图失败', failed: '配图任务失败', cancelled: '配图任务已停止',
}
