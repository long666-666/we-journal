import { reviewBatches, type AssistantRow, type ReviewEvent } from './archiveAssistant'
import { assistantRequest, readModel } from './research/runner'
import { loadReviewBatch, saveReviewBatch } from './research/store'
import { inputEstimate, readBudget } from './research/budget'
import { estimateWork } from './workEstimate'

export type Profile = 'general' | 'friend' | 'roommate' | 'work'
export const profiles = { general:'通用', friend:'朋友', roommate:'舍友', work:'合作' }

export function reviewPlan(rows:AssistantRow[], profile:Profile, clipped:number) {
  const batches = reviewBatches(rows)
  const parallel = readBudget().concurrency
  const inputs = batches.map(messages => ({ messages, profile, partial:!!clipped || batches.length > 1 }))
  const estimate = estimateWork({
    kind:'research', requests:inputs.length, parallel, inputChars:0,
    inputTokens:inputs.reduce((sum, body) => sum + inputEstimate(body), 0), outputPerRequest:1500,
  })
  return {inputs, estimate, parallel}
}

// Keys include the actual ordered rows, profile and provider. Short citation
// numbers belong to one selection only. Never reuse them by date alone.
async function cacheKey(values: unknown[]) {
  const bytes = new TextEncoder().encode(JSON.stringify(values))
  const hash = await crypto.subtle.digest('SHA-256',bytes)
  return Array.from(new Uint8Array(hash), x=>x.toString(16).padStart(2,'0')).join('')
}

export async function runReview(plan:ReturnType<typeof reviewPlan>, scope:string, signal:AbortSignal,
  progress:(done:number, reused:number)=>void) {
  const model = await readModel(signal)
  if (!model) throw Error('请先在设置中配置文本模型 API。')
  const budget = readBudget()
  const { inputs } = plan
  const results:ReviewEvent[][] = []
  let next = 0, done = 0, reused = 0, calls = 0, tokens = 0, unsaved = false
  let failure:Error|undefined
  async function worker() {
    while (next < inputs.length && !failure) {
      const index = next++, body = inputs[index]
      try {
        signal.throwIfAborted()
        const key = await cacheKey([scope,model,body])
        const previous = await loadReviewBatch(key).catch(()=>undefined)
        signal.throwIfAborted()
        if (failure) return
        if (previous) {
          results[index] = previous
          reused++
        } else {
          const cost = inputEstimate(body)
          if (calls >= budget.maxCalls || tokens + cost > budget.maxTokens) {
            throw Error('已达到本次请求或输入预算。可以接着复核，或在设置中调整 Skill 预算。')
          }
          calls++
          tokens += cost
          const {events} = await assistantRequest<{events:ReviewEvent[]}>('affinity-review',body,signal)
          signal.throwIfAborted()
          results[index] = events
          await saveReviewBatch(key,events).catch(()=>{ unsaved = true })
        }
        progress(++done,reused)
      } catch (err) {
        failure ??= err instanceof Error ? err : Error('好感度复核失败。')
      }
    }
  }
  await Promise.all(Array.from({length:Math.min(plan.parallel, inputs.length)}, worker))
  signal.throwIfAborted()
  if (failure) throw Error(failure.message + ' 已完成 ' + done + '/' + inputs.length + ' 批。' +
    (unsaved ? '部分批次未能写入浏览器。' : done ? '重试会复用已完成的批次。' : ''))
  return { events:results.flat(), reused, unsaved }
}
