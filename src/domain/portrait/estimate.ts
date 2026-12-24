import { estimateTextTokens, estimateWork } from '../workEstimate'
import { portraitBatchLimits, type Batch, type PortraitBook, type PortraitMemory } from './memory'

export const portraitParallel = 3

// Both the preview and the running job use the same earlier, approved titles.
export const portraitTitles = (book: PortraitBook) => book.records
  .filter(m => m.source === 'model' && m.forWriting && m.last)
  .sort((a, b) => b.last.localeCompare(a.last))

export function portraitContext(history: readonly PortraitMemory[], batch: Batch) {
  const day = batch.targets[0].at.slice(0, 10)
  const titles: string[] = []
  for (const item of history) {
    if (item.last >= day) continue
    titles.push(item.last + ' ' + item.subject + ' ' + item.title)
    if (titles.length === 20) break
  }
  return titles.join('\n')
}

export function estimatePortrait(batches: readonly Batch[], book: PortraitBook) {
  if (!batches.length) return undefined
  const history = portraitTitles(book)
  let inputChars = 0, inputTokens = 0, outputTokens = 0
  for (const [index, batch] of batches.entries()) {
    const context = portraitContext(history, batch)
    // Match the provider-facing rows in server/portraitModel.mjs. The browser's
    // message keys are replaced by small integers before the model sees them.
    const messages = batch.rows.map(({at, sender, text}, i) => ({
      id: i + 1, at: at.slice(0, 19).replace(' ', 'T'), sender, text,
    }))
    const payload = JSON.stringify({messages, ...(context && {context})})
    inputChars += payload.length
    inputTokens += estimateTextTokens(payload)
    // Later batches may also receive up to 20 new titles from earlier work.
    if (index >= portraitParallel && batches[index - portraitParallel].targets[0].at.slice(0, 10) < batch.targets[0].at.slice(0, 10)) {
      const existing = context ? context.split('\n').length : 0
      inputTokens += Math.max(0, 20 - existing) * 20
    }
    // A full batch typically yields around twenty short, structured records.
    // Scale the estimate down for small updates and partial final batches.
    const chars = batch.targets.reduce((sum, row) => sum + row.text.length, 0)
    const fill = Math.min(1, Math.max(batch.targets.length / portraitBatchLimits.targets, chars / portraitBatchLimits.chars))
    outputTokens += Math.round(80 + fill * 1_800)
  }
  return estimateWork({
    kind: 'portrait', requests: batches.length, parallel: portraitParallel,
    inputChars, inputTokens, extraInputPerRequest: 850,
    outputPerRequest: Math.ceil(outputTokens / batches.length),
  })
}
