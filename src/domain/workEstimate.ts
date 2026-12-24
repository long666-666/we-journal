// This is a local workload estimate. Never send text or images just to obtain a quote.
export type WorkKind = 'portrait' | 'journal' | 'research' | 'visual'
export type WorkEstimate = {
  inputTokens: number
  outputTokens: number
  requests: number
  images: number
  seconds: number
  calibrated?: boolean
}
type Plan = {
  kind: WorkKind
  inputChars: number
  inputTokens?: number
  requests: number
  parallel?: number
  serialRequests?: number
  images?: number
  extraInputPerRequest?: number
  outputPerRequest?: number
}
const defaults = {
  portrait: {seconds: 42, output: 1800},
  journal: {seconds: 32, output: 1100},
  research: {seconds: 28, output: 1000},
  visual: {seconds: 78, output: 350},
}
const key = (kind: WorkKind) => 'wejourney.estimate.ms.v1.' + kind
const count = (value: number) => Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0
const format = new Intl.NumberFormat('zh-CN')

// Approximate mixed Chinese prose, JSON, timestamps, English words and emoji separately.
export function estimateTextTokens(text: string) {
  let total = 0
  for (const part of text.matchAll(/[a-zA-Z]+|\d+|\s+|[\u3400-\u9fff]|[^]/gu)) {
    const s = part[0], ch = s.codePointAt(0)!
    if (ch >= 0x3400 && ch <= 0x9fff) total += .85
    else if (ch > 0xffff) total += 2
    else if (/[a-zA-Z]/.test(s)) total += Math.ceil(s.length / 5)
    else if (/\d/.test(s)) total += Math.ceil(s.length / 3)
    else if (/\s/.test(s)) total += .25
    else total += .65
  }
  return Math.ceil(total)
}

function samples(kind: WorkKind): number[] {
  try {
    const rows = JSON.parse(localStorage.getItem(key(kind)) ?? '[]')
    return Array.isArray(rows) ? rows.filter(ms => Number.isFinite(ms) && ms >= 1000 && ms <= 600_000).slice(-20) : []
  } catch { return [] }
}

export function recordWorkSample(kind: WorkKind, elapsedMs: number) {
  if (!Number.isFinite(elapsedMs) || elapsedMs < 1000 || elapsedMs > 600_000) return
  try { localStorage.setItem(key(kind), JSON.stringify([...samples(kind), Math.round(elapsedMs)].slice(-20))) }
  catch { /* Estimation also works without persistent browser storage. */ }
}

export function estimateWork(plan: Plan): WorkEstimate {
  const requests = count(plan.requests), images = count(plan.images ?? 0)
  const parallel = Math.max(1, count(plan.parallel ?? 1))
  const serial = Math.min(requests, count(plan.serialRequests ?? 0))
  const reference = samples(plan.kind).sort((a,b) => a-b)
  const calibrated = reference.length >= 3
  const duration = calibrated ? reference[Math.floor(reference.length / 2)] / 1000 : defaults[plan.kind].seconds
  // A visual worker handles the prompt and its image sequentially within the same slot.
  const tasks = plan.kind === 'visual' ? Math.max(requests, images) : requests
  const waves = serial + Math.ceil((tasks - serial) / parallel)
  return {
    requests, images, calibrated,
    inputTokens: count((plan.inputTokens ?? plan.inputChars * .7) + (plan.extraInputPerRequest ?? 0) * requests),
    outputTokens: count((plan.outputPerRequest ?? defaults[plan.kind].output) * requests),
    seconds: Math.ceil(waves * duration),
  }
}

export function combineEstimates(...parts: (WorkEstimate | undefined)[]): WorkEstimate {
  return parts.reduce<WorkEstimate>((result, item) => !item ? result : ({
    inputTokens: result.inputTokens + item.inputTokens, outputTokens: result.outputTokens + item.outputTokens,
    seconds: result.seconds + item.seconds, requests: result.requests + item.requests, images: result.images + item.images,
    calibrated: Boolean(item.calibrated || result.calibrated),
  }), {inputTokens:0,outputTokens:0,seconds:0,requests:0,images:0})
}

export function formatDuration(seconds: number) {
  if (seconds <= 0) return '本机处理'
  if (seconds < 60) return Math.ceil(seconds) + ' 秒'
  const minutes = Math.ceil(seconds / 60)
  return minutes < 60 ? minutes + ' 分钟' : Math.floor(minutes / 60) + ' 小时' + (minutes % 60 ? ' ' + minutes % 60 + ' 分钟' : '')
}

export function formatWorkEstimate(value: WorkEstimate) {
  const {inputTokens,outputTokens,seconds,images} = value
  const total = inputTokens + outputTokens
  const time = seconds ? '预计 ' + formatDuration(seconds) : '本机处理'
  return time + ' · ' + (total ? '约 ' : '') + format.format(total) + ' Token' +
    (total ? '（输入 ' + format.format(inputTokens) + '，输出 ' + format.format(outputTokens) + '）' : '') +
    (images ? ' · 另计 ' + images + ' 张图' : '')
}

// Job snapshots contain only counts, never message text, prompts, keys or reference images.
const visualKey = 'wejourney.visual-estimates.v1'
function visualEstimates(): [string,WorkEstimate][] {
  try {
    const rows = JSON.parse(localStorage.getItem(visualKey) ?? '[]')
    return Array.isArray(rows) ? rows.filter(r => Array.isArray(r) && typeof r[0] === 'string' &&
      Number.isFinite(r[1]?.seconds) && Number.isFinite(r[1]?.inputTokens) && Number.isFinite(r[1]?.outputTokens)) : []
  } catch { return [] }
}
export function rememberVisualEstimate(id: string, estimate: WorkEstimate) {
  try {
    const rows = visualEstimates().filter(row => row[0] !== id)
    localStorage.setItem(visualKey, JSON.stringify([[id,estimate], ...rows.slice(0,99)]))
  } catch { /* Job submission must not depend on the estimate cache. */ }
}
export function readVisualEstimate(id: string) {
  return visualEstimates().find(row => row[0] === id)?.[1]
}
