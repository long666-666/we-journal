import { useEffect, useMemo, useState } from 'react'
import { Download, Printer, Sparkles } from 'lucide-react'
import type { Archive, Message } from '../../domain/types'
import { useAnnualReport } from './useAnnualReport'
import { annualChapters, type AnnualNarrative } from './annualChapters'
import { PaperReader, pad } from './PaperReader'
import './annual.css'

type Props = {
  archive: Archive
  demo?: boolean
  onOpenContact: (id: string) => void
  onOpenChat: (id: string, messageId: string) => void
}
const bookmarks = new WeakMap<Archive, { year: string; y: number; chapter: string }>()
const keyFor = (year: string) => 'wejourney.annual.narrative.' + year

function readNarrative(year: string, fingerprint: string): AnnualNarrative | null {
  try {
    const value = JSON.parse(localStorage.getItem(keyFor(year)) || 'null')
    return value?.summary && value.fingerprint === fingerprint
      ? { summary: String(value.summary), findings: Array.isArray(value.findings) ? value.findings.map(String) : [] }
      : null
  } catch { return null }
}

export function AnnualReport({ archive, demo, onOpenContact, onOpenChat }: Props) {
  const years = useMemo(() => [...new Set(archive.messages.map(m => m.at.slice(0, 4)))].sort().reverse(), [archive])
  const [bookmark] = useState(() => bookmarks.get(archive))
  const [choice, choose] = useState(bookmark?.year ?? years[0] ?? '')
  const [chapter, setChapter] = useState(bookmark?.chapter ?? 'cover')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [generated, setGenerated] = useState<{ key: string; value: AnnualNarrative } | null>(null)
  const year = years.includes(choice) ? choice : years[0] ?? String(new Date().getFullYear())
  const report = useAnnualReport(archive, year)
  const narrativeKey = year + ':' + report?.fingerprint
  const narrative = useMemo(() => !report ? null : generated?.key === narrativeKey ? generated.value : readNarrative(year, report.fingerprint), [generated, narrativeKey, report, year])
  const chapters = useMemo(() => !report ? [] : annualChapters(report, narrative, onOpenContact, (m: Message) => {
    bookmarks.set(archive, { year, y: window.scrollY, chapter })
    onOpenChat(m.contactId, m.id)
  }), [report, narrative, onOpenContact, onOpenChat, archive, year, chapter])

  useEffect(() => {
    if (!bookmark) return
    bookmarks.delete(archive)
    const frame = requestAnimationFrame(() => window.scrollTo({ top: bookmark.y, behavior: 'instant' }))
    return () => cancelAnimationFrame(frame)
  }, [archive, bookmark])

  async function generate() {
    if (!report) return
    setBusy(true)
    setNotice('')
    try {
      const { messageCount, contacts, activeDays, textLength, max, night, starts, nights, language } = report
      const quote = (m: Message) => ({ at: m.at, sender: m.sender, text: m.text.slice(0, 110) })
      const response = await fetch('/api/annual/narrative', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          year, stats: { messages: messageCount, contacts, activeDays, textLength, peak: max, night, privateStarts: starts,
            deepNightSessions: nights.sessions, goodnightSessions: nights.goodnights, talkedAfterGoodnight: nights.afterGoodnight },
          contacts: report.people.slice(0, 8).map(({ name, kind, total, activeDays }) => ({ name, kind, total, activeDays })),
          topics: report.topics, language: { phrase: language.phrase, total: language.total, scope: language.scope,
            invites: language.invites && { ...language.invites, examples: undefined } },
          moments: [...nights.cases.slice(0, 2), ...nights.moments.slice(0, 3)]
            .map(s => ({ from: s.from, to: s.to, themes: s.themes, evidence: s.evidence.map(quote) })),
          plans: report.plans.slice(0, 6).map(p => ({ title: p.title, status: p.status,
            evidence: [p.proposed, ...p.evidence.slice(1).slice(-2)].map(quote) })),
        }),
      })
      const result = await response.json().catch(() => ({}))
      if (!response.ok || !result.summary) throw new Error(result.error || '未收到可用的年度摘要。')
      const value = { summary: String(result.summary), findings: Array.isArray(result.findings) ? result.findings.map(String).slice(0, 5) : [] }
      setGenerated({ key: narrativeKey, value })
      try { localStorage.setItem(keyFor(year), JSON.stringify({ ...value, fingerprint: report.fingerprint })) }
      catch { setNotice('摘要已生成，本机存储空间不足，刷新后需重新生成。') }
      setChapter('conclusions')
      requestAnimationFrame(() => document.getElementById('annual-conclusions')?.scrollIntoView({ block: 'start' }))
    } catch (error) { setNotice(error instanceof Error ? error.message : '年度摘要生成失败。') }
    finally { setBusy(false) }
  }
  function download() {
    const text = document.querySelector<HTMLElement>('.annual-report')?.innerText ?? ''
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }))
    link.download = 'wejourney-' + year + '-annual-report.txt'
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 0)
  }
  const blank = !report?.messageCount
  return <section className="workspace annual-page">
    <div className="annual-controls">
      <label>年份<select aria-label="报告年份" value={year} disabled={busy} onChange={e => {
        choose(e.target.value); setChapter('cover'); setNotice(''); window.scrollTo(0, 0)
      }}>{years.map(y => <option key={y} value={y}>{y} 年</option>)}</select></label>
      {!blank && <>
        <label>章节<select aria-label="报告章节" value={chapter} onChange={e => {
          setChapter(e.target.value)
          document.getElementById('annual-' + e.target.value)?.scrollIntoView({ block: 'start', behavior: 'smooth' })
        }}>{chapters.map((c, i) => <option key={c.id} value={c.id}>{i > 0 && pad(i) + '　'}{c.title}</option>)}</select></label>
        <div className="ar-actions">
          <button type="button" className="button" disabled={busy} onClick={generate} title="将统计、联系人名称和精选原话发送给设置中的文本模型"><Sparkles size={15} />{busy ? '正在撰写…' : narrative ? '重新撰写摘要' : 'AI 研究摘要'}</button>
          <button type="button" className="button" onClick={download}><Download size={15} />导出文本</button>
          <button type="button" className="button ar-print" onClick={async () => { await document.fonts.ready; window.print() }}><Printer size={16} />打印 / 保存 PDF</button>
        </div>
      </>}
    </div>
    {notice && <p role="status" className="annual-ai-notice">{notice}</p>}
    {!report ? <div className="ar-loading" role="status">正在本机整理 {year} 年的会话、邀约与深夜交流…</div>
      : blank ? <div className="empty-state">这年没有可分析的文字记录，请选择其他年份。</div>
      : <PaperReader key={year} year={year} demo={demo} chapters={chapters} />}
  </section>
}
