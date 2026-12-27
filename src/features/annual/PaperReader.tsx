import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { paginate } from './pagination'

export type Chapter = { id: string; title: string; label: string; blocks: ReactNode[] }
export const pad = (value: number) => String(value).padStart(2, '0')

export function PaperReader({ year, chapters, demo }: { year: string; chapters: Chapter[]; demo?: boolean }) {
  const measure = useRef<HTMLDivElement>(null)
  const [pages, setPages] = useState<ReturnType<typeof paginate>>([])
  const units = chapters.flatMap((chapter, i) => chapter.blocks.map((block, j) => ({
    chapter, head: j === 0, key: chapter.id + '-' + j,
    content: <>{j === 0 && i > 0 && <div className="ar-heading">
      <span>{pad(i)}<i /></span><h2>{chapter.title}</h2><small>{chapter.label}</small>
    </div>}{block}</>,
  })))

  useLayoutEffect(() => {
    const root = measure.current!
    const ruler = root.firstElementChild as HTMLElement
    const nodes = Array.from(root.querySelectorAll<HTMLElement>('.ar-unit'))
    let active = true
    const reflow = () => {
      const available = ruler.getBoundingClientRect().height - 5
      if (!active || available < 1 || !root.isConnected) return
      const layout = paginate(nodes.map((element, i) => ({
        height: Math.ceil(element.getBoundingClientRect().height), startsSection: units[i].head,
      })), available)
      setPages(old => JSON.stringify(old) === JSON.stringify(layout) ? old : layout)
    }
    reflow()
    const observer = new ResizeObserver(reflow)
    nodes.forEach(node => observer.observe(node))
    void document.fonts.ready.then(reflow)
    return () => { active = false; observer.disconnect() }
  }, [chapters])

  return <>
    {/* This hidden column has the physical width of A4 body text even on phones. */}
    <div className="ar-measure ar-paper" aria-hidden="true" inert ref={measure}>
      <div className="ar-ruler" />
      {units.map(u => <div key={u.key} className="ar-unit">{u.content}</div>)}
    </div>
    <div className="annual-report ar-paper">
      {pages.map(({ start, end, gap }, i) => {
        const parts = units.slice(start, end)
        if (!parts.length) return null
        return <article className="paper-page" key={i} aria-label={'第 ' + (i + 1) + ' 页'}>
          <header className="ar-running"><b>WEJOURNEY　/　ANNUAL REVIEW</b>
            <span>{year}　·　{parts[0].chapter.label}{!parts[0].head && '　续'}</span></header>
          <div className="ar-body" style={{ gap }}>
            {parts.map(u => <div key={u.key} className="ar-unit" id={u.head ? 'annual-' + u.chapter.id : undefined}>{u.content}</div>)}
          </div>
          <footer className="ar-footer"><span>人际交往年度研究　·　{year}{demo && '　/　虚构演示档案'}</span>
            <span>WEJOURNEY　 <b>{pad(i + 1)}</b>　/　{pad(pages.length)}</span></footer>
        </article>
      })}
    </div>
  </>
}
