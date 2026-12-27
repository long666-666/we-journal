// Persistent server-side spend guard for one research run.
// Counts actual provider usage when available and falls back to a conservative estimate.
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { failure } from './modelConnection.mjs'

const file = process.env.WEJOURNEY_RESEARCH_BUDGET_FILE || fileURLToPath(new URL('../.wejourney/research-budget.json', import.meta.url))
const directory = dirname(file)
const maxRememberedRuns = 96
let queue = Promise.resolve()

function locked(task) {
  const result = queue.then(task, task)
  queue = result.catch(() => {})
  return result
}

async function readState() {
  try {
    const data = JSON.parse(await readFile(file, 'utf8'))
    return data && typeof data === 'object' && data.runs && typeof data.runs === 'object' ? data : { version: 1, runs: {} }
  } catch (error) {
    if (error.code === 'ENOENT') return { version: 1, runs: {} }
    // A corrupt local budget file must not silently reset spending to zero.
    throw failure(500, '无法读取本机研究预算记录。请检查 .wejourney/research-budget.json。', 'BUDGET_STORE_ERROR')
  }
}

async function writeState(state) {
  const ordered = Object.entries(state.runs).sort((a, b) => (b[1].updatedAt || 0) - (a[1].updatedAt || 0)).slice(0, maxRememberedRuns)
  const next = { version: 1, runs: Object.fromEntries(ordered) }
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const temporary = file + '.' + randomUUID() + '.tmp'
  try {
    await writeFile(temporary, JSON.stringify(next) + '\n', { mode: 0o600, flag: 'wx' })
    await rename(temporary, file)
  } finally {
    await rm(temporary, { force: true }).catch(() => {})
  }
}

/** Conservative input estimate used only for reservation; actual usage replaces it after the call. */
export function estimatePromptTokens(messages) {
  const text = JSON.stringify(messages)
  let ascii = 0
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) <= 0x7f) ascii++
  return 2200 + Math.ceil(ascii / 3 + (text.length - ascii) * 1.35)
}

function numberFrom(...values) {
  for (const value of values) if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return Math.round(value)
  return undefined
}

/** OpenAI-compatible prompt/completion tokens, plus common alternate provider field names. */
export function normalizeUsage(usage, fallbackInput) {
  const source = usage && typeof usage === 'object' ? usage : {}
  const input = numberFrom(source.prompt_tokens, source.input_tokens, source.promptTokens, source.inputTokens)
  const output = numberFrom(source.completion_tokens, source.output_tokens, source.completionTokens, source.outputTokens)
  const total = numberFrom(source.total_tokens, source.totalTokens)
  if (input === undefined && output === undefined && total === undefined) {
    return { input: fallbackInput, output: 0, total: fallbackInput, reported: false }
  }
  const prompt = input ?? Math.max(0, (total ?? 0) - (output ?? 0))
  const completion = output ?? Math.max(0, (total ?? 0) - prompt)
  return { input: prompt, output: completion, total: total ?? prompt + completion, reported: true }
}

function limitsFrom(calls, tokens) {
  const maxCalls = Number(calls), maxTokens = Number(tokens)
  if (!Number.isInteger(maxCalls) || maxCalls < 1 || maxCalls > 3000 || !Number.isInteger(maxTokens) || maxTokens < 1000 || maxTokens > 50_000_000) {
    throw failure(400, '研究预算请求头无效。', 'BUDGET_INVALID')
  }
  return { maxCalls, maxTokens }
}

/**
 * Reserve one real provider call before it is sent. The returned settle() replaces the
 * reservation with actual usage, or keeps the estimate when the provider omitted usage
 * or the request failed (a failed request may still have been billed upstream).
 */
export async function reserveModelCall(runId, rawLimits, estimatedInput) {
  if (typeof runId !== 'string' || !/^[A-Za-z0-9_.:-]{8,128}$/.test(runId)) throw failure(400, '研究运行编号无效。', 'BUDGET_INVALID')
  const limits = limitsFrom(rawLimits?.calls, rawLimits?.tokens)
  const estimate = Math.max(1, Math.ceil(estimatedInput || 1))
  const reservedInput = Math.ceil(estimate * 1.1)

  const reservation = await locked(async () => {
    const state = await readState()
    let run = state.runs[runId]
    if (!run) {
      run = state.runs[runId] = {
        createdAt: Date.now(), maxCalls: limits.maxCalls, maxTokens: limits.maxTokens,
        calls: 0, inputTokens: 0, outputTokens: 0, totalTokens: 0,
        reservedCalls: 0, reservedInput: 0, usageReported: 0, usageEstimated: 0,
      }
    }
    run.updatedAt = Date.now()
    if (run.calls + run.reservedCalls + 1 > run.maxCalls) {
      throw failure(409, '本次研究的服务端预算已用完（模型请求次数）。已完成的材料仍然保留，可调高预算后开始新运行。', 'BUDGET_EXHAUSTED')
    }
    if (run.inputTokens + run.reservedInput + reservedInput > run.maxTokens) {
      throw failure(409, '本次研究的服务端预算已用完（输入 token 估算）。已完成的材料仍然保留，可调高预算后开始新运行。', 'BUDGET_EXHAUSTED')
    }
    run.reservedCalls += 1
    run.reservedInput += reservedInput
    await writeState(state)
    return { runId, estimatedInput: estimate, reservedInput }
  })

  let finished = false
  return {
    async settle(usage) {
      if (finished) return
      finished = true
      await locked(async () => {
        const state = await readState()
        const run = state.runs[runId]
        if (!run) return
        const actual = normalizeUsage(usage, estimate)
        run.reservedCalls = Math.max(0, run.reservedCalls - 1)
        run.reservedInput = Math.max(0, run.reservedInput - reservation.reservedInput)
        run.calls += 1
        run.inputTokens += actual.input
        run.outputTokens += actual.output
        run.totalTokens += actual.total
        if (actual.reported) run.usageReported += 1; else run.usageEstimated += 1
        run.updatedAt = Date.now()
        await writeState(state)
      })
    },
  }
}

/** Read-only snapshot used by tests/diagnostics; never contains prompt or chat text. */
export async function readBudgetSnapshot(runId) {
  return locked(async () => {
    const state = await readState()
    const run = state.runs[runId]
    return run ? { ...run } : null
  })
}
