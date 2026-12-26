import type { ResearchReport } from './types'

// Old deep runs may have saved the statistical scaffold without authorError.
// A local run, by contrast, is complete as soon as its statistics are ready.
export function draftReason(report: ResearchReport): 'insufficient' | 'writing' | undefined {
  if (report.ai || report.mode === 'local') return
  if (report.investigation?.insufficient) return 'insufficient'
  if (report.authorError != null || report.mode === 'deep' || report.mode === 'paper') return 'writing'
}

export function draftExplanation(report: ResearchReport) {
  if (draftReason(report) === 'insufficient') return '补查后仍缺少能回答原问题的原话。请调整问题或日期后重新分析。'
  return report.authorError?.trim() || '这份记录没有完成正文写作，旧日志未保留具体原因。'
}
