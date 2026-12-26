import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type Ref } from 'react'
import { BookOpenText, Download, FileCode2, Printer, ChevronRight, X } from 'lucide-react'
import type { ResearchChapter, ResearchChart, ResearchEvent, ResearchReference, ResearchReport } from '../../domain/research/types'
import { returningSubjects } from '../../domain/research/events'
import { researchFamily } from '../../domain/research/skills'
import { draftReason } from '../../domain/research/reportState'
import { printPaper, savePaperHTML, savePaperPNG } from './exportPaper'
import { FigurePicker, isAnalysisKey, publicLayout, useEdition } from './StudyEdition'
import { arrangeFigures, FigureRow, FindingTable, MomentStrip, PhraseTable, StudyTable } from './StudyFigures'
import './paper.css'
import './study-layout.css'
import PaperTheme, { readPaperTheme, type PaperThemeId } from './PaperTheme'

type Props = { report: ResearchReport; onOpenChat: (messageId: string) => void }
type EventFilter = {dimension?:string; sender?:'self'|'other'; stance?:ResearchEvent['stance']}
type Block = { content: ReactNode }
const colors = ['#d96380', '#6586b8', '#db9857', '#6f9e92', '#9c779f']
const pad = (n: number) => String(n).padStart(2, '0')
const fmt = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 })
const short = (s: string, length: number) => Array.from(s).length > length ? Array.from(s).slice(0, length).join('') + '…' : s

// Buckets are disjoint. Only small series get a literal one-dot-per-observation
// plot. For a large sample each row is a proportional grid of 100 dots.
function DotPlot({ chart }: { chart: ResearchChart }) {
  const values = chart.series[0].values
  const total = values.reduce((s, x) => s + x, 0)
  const count = total <= 160 ? total : 100
  const labels = chart.labels
  const cols = count >= 64 ? Math.ceil(count / Math.ceil(Math.sqrt(count / 2.45))) : Math.ceil(Math.sqrt(count * 2.25))
  const pitch = Math.min(29, 305 / cols, 131 / Math.ceil(count / cols))
  let sum = 0
  const bounds = values.map(x => Math.round((sum += x) / total * count))
  return <>
    {Array.from({ length: count }, (_, i) => <circle key={i}
      cx={170 + (i % cols - (cols - 1) / 2) * pitch}
      cy={76 + (Math.floor(i / cols) - (Math.ceil(count / cols) - 1) / 2) * pitch}
      r={pitch * .393} fill={colors[bounds.findIndex(x => x > i) % colors.length]} />)}
    <text x="170" y="155" textAnchor="middle" fill="#766c66" fontSize="10.5">{count === total ? '每个点代表 1 ' + (chart.unit ?? '次') : '100 个点按占比分配，图例为实际数量'}</text>
    {labels.map((label, i) => <g key={i} transform={'translate(' + (12 + (i % 2) * 165) + ',' + (174 + Math.floor(i / 2) * 17) + ')'}>
      <circle cy="-3.5" r="4" fill={colors[i % colors.length]} />
      <text x="10" fontSize="11.5">{short(label, 7)}　{fmt.format(values[i])}</text>
    </g>)}
  </>
}

function ComparisonDots({chart, upper}: {chart:ResearchChart; upper:number}) {
  // Separate rows keep overlapping categories (e.g. days of support and care)
  // from being mistaken for parts of a single total.
  const scale = Math.ceil(upper / 21)
  const step = 146 / Math.min(21, upper)
  const band = 150 / chart.labels.length
  const line = Math.min(13, band / chart.series.length)
  return <>
    {chart.series.map((s,i)=><g key={i} transform={'translate('+(96+i*90)+',14)'}>
      <circle r="4" fill={colors[i]}/><text x="10" y="4" fontSize="11">{s.name}</text>
    </g>)}
    {chart.labels.map((label,i)=><g key={i} transform={'translate(0,'+(26+(i+.5)*band)+')'}>
      <text x="101" y="3.6" textAnchor="end" fontSize="10.8">{short(label,8)}<title>{label}</title></text>
      {chart.series.map((s,j)=>{
        const value=s.values[i]
        return <g key={j} transform={'translate(0,'+((j-(chart.series.length-1)/2)*line)+')'}>
          {Array.from({length:Math.ceil(value/scale)},(_,k)=>
            <circle key={k} cx={116+step*k} r="3" cy="0" fill={colors[j]}
              opacity={Math.min(1,(value-scale*k)/scale)*.7+.3}/>)}
          <text x="268" y="3.2" fill={colors[j]} fontSize={Math.min(10.8,line)}>{fmt.format(value)} {chart.unit}</text>
        </g>
      })}
    </g>)}
    <text x="170" y="194" textAnchor="middle" fill="#766c66" fontSize="10.5">{scale===1?'每个点代表 1 '+chart.unit:'每点代表 '+scale+' '+chart.unit+'，不足一个点的部分用浅色表示'}</text>
  </>
}

// Use a shared scale across actors and keep long research dimensions legible.
function ComparisonBars({ chart, upper }: { chart: ResearchChart; upper: number }) {
  const { labels, series } = chart
  const step = 165 / labels.length
  const band = Math.min(12, (step - 4) / series.length)
  return <>
    {series.map((s,i) => <g key={i} transform={'translate('+(113+i*96)+',12)'}>
      <rect width="10" height="6" y="-5" rx="1" fill={colors[i]}/>
      <text x="15" fontSize="10.5">{short(s.name, 7)}</text>
    </g>)}
    <path d="M107 25V192" stroke="#cfc1b5" strokeWidth=".8"/>
    {labels.map((label,i) => <g key={i} transform={'translate(0,'+(26+(i+.5)*step)+')'}>
      <text x="100" y="3.5" textAnchor="end" fontSize="10.6">{short(label,8)}<title>{label}</title></text>
      {series.map((s,j) => {
        const value=s.values[i]
        const width=value/upper*181
        return <g key={j} transform={'translate(107,'+(j-series.length/2)*band+')'}>
          <rect width={width} height={band*.83} fill={colors[j]} opacity=".88" rx="1">
            <title>{label+' · '+s.name+' '+fmt.format(value)+' '+(chart.unit??'')}</title>
          </rect>
          <text x={Math.min(186,width+4)} y={band*.42+3.4} fontSize={Math.min(10.3, band+1)}>{fmt.format(value)}</text>
        </g>
      })}
    </g>)}
    <text x="26" y="13" fontSize="10.5" fill="#796f64">{chart.unit}</text>
  </>
}

function Plot({ chart, number }: { chart: ResearchChart; number: number }) {
  const { labels, series } = chart
  const n = labels.length
  const upper = Math.max(0, ...series.flatMap(s => s.values))
  const dots = chart.type === 'dots' && series.length === 1 && labels.length <= 4
    && series[0].values.every(v => Number.isInteger(v) && v >= 0)
  const lines = chart.type === 'line' && n > 1
  const dates = labels.every(label=>/^\d{2}\/\d{2}(?:\/\d{2})?$/.test(label))
  const horizontal=chart.type==='paired'||(chart.type==='bar'&&!dates&&labels.some(label=>label.length>5))
  const ticks = upper <= 3 && Number.isInteger(upper) ? Math.max(1, upper) : 4
  const mag = 10 ** Math.floor(Math.log10((upper || 1) / ticks))
  const rawUnit = Math.ceil(upper / ticks / mag) * mag || 1
  const unit = series.every(s => s.values.every(Number.isInteger)) ? Math.ceil(rawUnit) : rawUnit
  const max = unit * ticks
  const y = (v: number) => 151 - 116 * v / max
  const step = 284 / Math.max(1, n)
  const x = (i: number) => 43 + step * (i + 0.5)
  const barWidth = Math.min(41, step * .73 / Math.max(1, series.length))
  const skip = n > 8 ? 2 : 1
  const palette = series.length === 1 && !lines ? ['#e7a35f'] : colors
  return <figure>
    <h4>{chart.title}</h4>
    <svg viewBox="0 0 340 202" role="img" aria-label={chart.title + '。' + series.map(s =>
      s.name + '，' + s.values.map((v, i) => labels[i] + ' ' + fmt.format(v)).join('，')).join('。')}>
      {!n || !upper ? <g>
        <path d="M25 72H315 M25 112H315 M25 152H315" stroke="#e9e3da"/>
        <text x="170" y="101" textAnchor="middle" fill="#776c66" fontSize="12">{n ? '各组记录均为 0' : '所选时段暂无记录'}</text>
      </g> : horizontal && series.length<=2 && n<=8 ? <ComparisonBars chart={chart} upper={upper}/>
        : dots ? <DotPlot chart={chart}/> : chart.type === 'dots' && series.length<=2 && n<=8
        ? <ComparisonDots chart={chart} upper={upper}/> : <>
        {Array.from({ length: ticks + 1 }, (_, i) => <g key={i}>
          <path d={'M40 ' + y(i * unit) + 'H330'} stroke={i ? '#e9e3dc' : '#c5bcb2'} strokeWidth=".9"/>
          <text x="34" y={y(i * unit) + 3.5} textAnchor="end" fill="#736961" fontSize="10.7">{fmt.format(i * unit)}</text>
        </g>)}
        <text x="12" y="16" fill="#766c66" fontSize="10.5">{chart.unit ?? ''}</text>
        {series.map((s, si) => {
          const color = palette[si % palette.length]
          return <g key={si}>
            <g transform={'translate(' + (320 - (series.length - si) * 102) + ',13)'}>
              <rect x="0" y="-5" width="11" height="6" fill={color} rx="1.5" />
              <text x="15" y="1" fontSize="10.7">{short(s.name, 7)}</text>
            </g>
            {lines && <polyline fill="none" stroke={color} strokeWidth="2.3" strokeLinejoin="round" strokeLinecap="round"
              points={s.values.map((v, i) => x(i) + ',' + y(v)).join(' ')}/>}
            {s.values.map((v, i) => {
              const left = x(i) + barWidth * (si - series.length / 2)
              const tip = labels[i] + ' · ' + s.name + ' ' + fmt.format(v) + (chart.unit ?? '')
              return <g key={i}>
                {lines ? <circle cx={x(i)} cy={y(v)} r="3.1" fill={color} stroke="white" strokeWidth=".9"><title>{tip}</title></circle>
                  : <rect x={left + .65} y={y(v)} width={barWidth - 1.3} height={151 - y(v)} fill={color}
                    opacity={series.length === 1 && v !== upper ? .57 : .92}><title>{tip}</title></rect>}
                {!lines && n * series.length <= 10 && <text x={left + barWidth / 2} y={y(v) - 5} fontSize="10.8" textAnchor="middle">{fmt.format(v)}</text>}
              </g>
            })}
          </g>
        })}
        {labels.map((label, i) => (i % skip === 0 || i === n - 1 && n % 2 === 1) && <text key={i} x={x(i)}
          y={n > 4 && n <= 8 ? 173 + (i % 2) * 15 : 175} fill="#736961" fontSize="11" textAnchor="middle">
          {dates ? label : short(label, n <= 4 ? (/[0-9]/.test(label)?9:6) : 5)}<title>{label}</title>
        </text>)}
      </>}
    </svg>
    <figcaption><b>Fig. {number}</b>{chart.caption}</figcaption>
  </figure>
}

function annotated(text: string, sources: ResearchReference[]) {
  return text.split(/(\[\d{1,3}\]|\d+(?:[,.]\d+)*%?)/g).map((value, i) => {
    if (i % 2 === 0) return value
    if (!value.startsWith('[')) return <strong key={i}>{value}</strong>
    const paper = sources[Number(value.slice(1,-1)) - 1]
    if (!paper) return value
    const url = referenceURL(paper.url)
    return <sup className="rp-cite" key={i}>{url
      ? <a href={url} title={paper.title} target="_blank" rel="noopener noreferrer">{value}</a>
      : value}</sup>
  })
}

// Break unusually long editable paragraphs at sentence boundaries while retaining
// every character. Individual display blocks are measured before pagination.
function chunks(text: string, limit = 360) {
  const parts: string[] = []
  const chars = Array.from(text)
  let start = 0
  while (start < chars.length) {
    let end = Math.min(start + limit, chars.length)
    if (end < chars.length) {
      for (let i = end - 1; i > start + limit * .55; i--) {
        if (/[。！？；\n]/u.test(chars[i])) { end = i + 1; break }
      }
    }
    parts.push(chars.slice(start, end).join(''))
    start = end
  }
  return parts
}

function referenceURL(url?: string) {
  if (!url) return
  try {
    const u = new URL(url)
    if (u.protocol === 'https:' && !u.username && !u.password) return u.href
  } catch { /* A title can stand alone without a URL. */ }
}

// The sharing model is deliberately constructed from public fields. Do not
// spread the report, Skill, or source objects into an exportable edition.
export function sharingReport(report: ResearchReport, includeQuotes = false): ResearchReport {
  if (draftReason(report)) throw Error('这份统计底稿尚未完成正文，无法生成分享版。')
  const chapters = report.investigation?.chapters ?? []
  const points = chapters.flatMap(c => c.points)
  const turns = (report.materials ?? []).flatMap(m => m.turns)
  const privateTexts = [...new Set([...report.evidence, ...points, ...turns]
    .map(e => e.text.trim()).filter(Boolean))].sort((a, b) => b.length - a.length)
  const stamps = new Set([...report.evidence, ...points, ...turns, ...(report.events ?? [])].map(t => t.at?.slice(11,19)).filter(Boolean))
  const ids = new Set([report.contactId, report.id, report.skill.id,
    ...report.evidence.map(e => e.id), ...points.map(p => p.id),
    ...chapters.flatMap(c => [...c.ids,...(c.compare ?? []),...(c.facts??[]).flatMap(f=>f.sourceIds)]),
    ...(report.layout?.findings??[]).flatMap(t=>t.rows.flatMap(r=>r.sourceIds??[])),
    ...(report.materials ?? []).map(m => m.id),
    ...(report.events ?? []).flatMap(e => [e.id, e.sceneId ?? '', ...e.sourceIds])].filter(Boolean))
  const unusualIds = [...ids].filter(id => !/^[\w-]+$/.test(id)).sort((a,b) => b.length-a.length)
  const redact = (text: string) => {
    let out = text
    for (const id of unusualIds) out = out.replaceAll(id,'〔隐去〕')
    const name=report.contactName
    if(name)out=/^\d+$/.test(name)?out.replace(new RegExp('(?<![\\d.])'+name+'(?![\\d.%]|\\s*(?:年|月|日|天|条|秒|分|次|件|点))','g'),'好友'):out.replaceAll(name,'好友')
    return out
      .replace(/wxid_[\w-]+|[\w.+-]+@[\w.-]+\.\w+|(?:\+?86[- ]?)?1[3-9]\d{9}|\b\d{17}[\dx]\b|https?:\/\/\S+|@[\p{L}\p{N}_.-]+/giu, '〔隐去〕')
      .replace(/\b\d{4}[-/]\d{2}[-/]\d{2}[T ]\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)?/g, '〔隐去〕')
      .replace(/\b\d{2}:\d{2}:\d{2}\b/g, t => stamps.has(t) ? '〔隐去〕' : t)
      .replace(/\[(?:S|E|M)\d+(?:\s*[,，、]\s*[SEM]?\d+)*\]/gi,'')
      .replace(/[\w-]+/g, key => ids.has(key) && (!/^\d+$/.test(key) || key.length > 6) ? '〔隐去〕' : key)
  }
  const mask = (text: string) => {
    let out = text
    for (const token of privateTexts) {
      if (token.length >= 4 || out === token) out = out.replaceAll(token,'〔隐去〕')
      else if (out.includes(token)) for (const [left,right] of [['「','」'],['“','”'],['"','"']]) {
        out = out.replaceAll(left+token+right,'〔隐去〕')
      }
    }
    return redact(out)
  }
  const publicURL = (url?:string) => {
    const href = referenceURL(url)
    if (!href) return
    try {
      const link = new URL(href)
      if (link.search || link.hash) return
      const decoded = decodeURIComponent(href)
      if ((report.contactName && decoded.includes(report.contactName)) ||
          privateTexts.some(t => t.length >= 4 && decoded.includes(t)) ||
          [...ids].some(id => id.length >= 3 && decoded.includes(id))) return
      return href
    } catch { return }
  }
  const { kind, intent, focus, grouping, chart, gapMinutes, version, style } = report.skill
  const { start,end,messageCount,ai,demo,reviewed,mode,caseStudy } = report
  const c = report.coverage
  return {
    id:'', createdAt:'', contactId:'', contactName:'好友', start,end,messageCount,ai,demo,reviewed,mode,caseStudy,
    skill:{id:'', version, kind, intent, focus, grouping, chart, gapMinutes,style:style==='academic'?'academic':undefined, name:researchFamily(report.skill)==='preference'?'偏好':'',
      goal:'', instructions:'', keywords:[], exclusions:[], questions:[]},
    coverage:c && {total:c.total,readable:c.readable,keywordHits:c.keywordHits,reviewed:c.reviewed,batches:c.batches,
      cached:c.cached,accepted:c.accepted,rejected:c.rejected,uncertain:c.uncertain,merged:c.merged},
    title: mask(report.title), abstract: mask(report.abstract), conclusion: mask(report.conclusion),
    method: mask(report.method), limitations: mask(report.limitations),
    layout:report.layout&&publicLayout(report.layout,mask),
    sections: report.sections.map(s => ({ heading: mask(s.heading), paragraphs: s.paragraphs.map(mask),
      chapterIndex:Number.isInteger(s.chapterIndex)?s.chapterIndex:undefined,
      figureKeys:s.figureKeys?.filter(isAnalysisKey) })),
    table: { title: mask(report.table.title), headers: report.table.headers.map(mask), rows: report.table.rows.map(r => r.map((s,i)=>i&&/^\d{1,7}(?:\.\d+)?%?$/.test(s)?s:mask(s))) },
    metrics: report.metrics.map(m => ({ label: mask(m.label), value: /^\d{1,7}(?:\.\d+)?(?:%| [条次件天项个])$/.test(m.value)?m.value:mask(m.value), detail: m.detail ? mask(m.detail) : undefined })),
    evidence: includeQuotes ? report.evidence.map(e => ({ id:'',at:'',sender:e.sender,text:redact(e.text),label:mask(e.label) })) : [],
    charts: report.charts.map(c => ({ type:c.type,unit:c.unit && mask(c.unit),title:mask(c.title),caption:mask(c.caption),labels:c.labels.map(mask),
      series: c.series.map(s => ({ name:mask(s.name), values:[...s.values] })) })),
    literatureNote: report.literatureNote && mask(report.literatureNote),
    references: report.references.map(r => ({ title: mask(r.title), source:r.source, note:r.note && mask(r.note),
      url: publicURL(r.url) })),
  }
}

function Heading({ index, children }: { index: number; children: ReactNode }) {
  return <h3 className="rp-heading"><i>{pad(index)}</i>{children}</h3>
}

const stanceLabels = { support:'已纳入', unclear:'待确认', counter:'已排除' } as const
const eventPageSize = 12

// Events are a private, navigable index. Never attach message IDs, unredacted
// event objects or their summaries to the printable/share DOM.
function EventIndex({report,onOpenChat,onClose,initial}: Props & {onClose:()=>void;initial:EventFilter}) {
  const dialog=useRef<HTMLDialogElement>(null)
  const [sender, setSender]=useState<string>(initial.sender??'')
  const [stance, setStance]=useState<string>(initial.stance??'')
  const [dimension,setDimension]=useState(initial.dimension??'')
  const [query, setQuery]=useState('')
  const [page, setPage]=useState(0)
  useEffect(()=>{
    const el=dialog.current
    if(el && !el.open) el.showModal()
  },[])
  const events=useMemo(()=>(report.events??[]).slice().sort((a,b)=>a.at.localeCompare(b.at)),[report.events])
  const dimensions=useMemo(()=>[...new Set(events.map(e=>e.label))],[events])
  const matches=useMemo(()=>{
    const value=query.trim().toLowerCase()
    return events.filter(e=>(!sender || sender===e.sender) && (!stance || e.stance===stance) && (!dimension || dimension===e.label) &&
      (!value || [e.at, e.label,e.reason,e.subject].some(field=>field.toLowerCase().includes(value))))
  },[events,sender,stance,query,dimension])
  const c=report.coverage
  const behavior=report.skill.intent==='behavior'
  const names={self:'我',other:report.contactName}
  const count=Math.ceil(matches.length/eventPageSize)
  const start=page*eventPageSize
  function sources(event: ResearchEvent) {
    const ids=[...new Set(event.sourceIds.length?event.sourceIds:[event.id])]
    return <div className="rp-source-links">
      {ids.map((id,i)=><button type="button" key={id} onClick={()=>onOpenChat(id)}>
        {ids.length>1?'原话 '+(i+1):'查看原话'}<ChevronRight size={13}/></button>)}
    </div>
  }
  return <dialog aria-label="事件与原话" ref={dialog} className="rp-index" onClose={onClose} data-private="">
    <header>
      <div><h2>事件与原话</h2><span>按发生时间排列 · 仅个人版可见</span></div>
      <button type="button" className="rs-icon" onClick={()=>dialog.current?.close()} aria-label="关闭事件与原话"><X size={20}/></button>
    </header>
    {c && <p className="rp-index-coverage">{c.reviewed>0
      ? <>全文覆盖 {fmt.format(c.reviewed)} 条文字，纳入 {fmt.format(c.accepted)} 条线索，合并为 {fmt.format(c.merged)} 件事。
        另有 {fmt.format(c.uncertain)} 条待确认、{fmt.format(c.rejected)} 条{behavior?'反例。同一件事可以有多项特征。':'已排除。'}</>
      : <>找到 {fmt.format(c.keywordHits)} 条字面匹配，尚未核对语境。</>}</p>}
    <div className={'rp-index-filters'+(dimensions.length>1?' rp-multiple':'')}>
      <input type="search" placeholder="查找主题、日期或理由" aria-label="搜索事件" value={query} onChange={e=>{setQuery(e.target.value);setPage(0)}}/>
      <select aria-label="按发言人筛选" value={sender} onChange={e=>{setSender(e.target.value);setPage(0)}}>
        <option value="">双方</option><option value="self">我</option><option value="other">{names.other}</option>
      </select>
      {report.reviewed && <select aria-label="按判断结果筛选" value={stance} onChange={e=>{setStance(e.target.value);setPage(0)}}>
        <option value="">所有结果</option>
        {Object.entries(stanceLabels).map(([key,label])=><option key={key} value={key}>{behavior&&key==='counter'?'反例':label}</option>)}
      </select>}
      {dimensions.length>1 && <select aria-label="按研究维度筛选" value={dimension} onChange={e=>{setDimension(e.target.value);setPage(0)}}>
        <option value="">全部维度</option>{dimensions.map(label=><option key={label} value={label}>{label}</option>)}
      </select>}
    </div>
    <div className="rp-index-body" key={JSON.stringify([query,sender,stance,dimension,page])}>
      {!matches.length && <p>没有找到匹配的事件。</p>}
      {matches.slice(start,start+eventPageSize).map((e,i)=><article key={i} data-stance={e.stance}>
        <div className="rp-index-meta"><time>{e.at.slice(0,16).replace('T',' ')}</time>
          <b>{names[e.sender]}</b><em>{behavior&&e.stance==='counter'?'反例':report.reviewed?stanceLabels[e.stance]:'字面匹配'}</em></div>
        <h3>{e.subject || e.label}</h3>
        <p>{e.outsideTopic && <strong>{e.stance==='unclear'?'所指不明':'主题不符'} · </strong>}
          {e.subject && e.label!==e.subject && <strong>{e.label} · </strong>}{e.reason}</p>
        {sources(e)}
      </article>)}
    </div>
    <footer>
      <span aria-live="polite">{matches.length ? (start+1)+' – '+Math.min(start+eventPageSize,matches.length)+' / '+fmt.format(matches.length) : '0 条结果'}</span>
      <button type="button" className="button" disabled={!page} onClick={()=>setPage(p=>p-1)}>上一页</button>
      <button type="button" className="button" disabled={page+1>=count} onClick={()=>setPage(p=>p+1)}>下一页</button>
    </footer>
  </dialog>
}

function isArchive(ref: ResearchReference) {
  return ref.source === 'archive' || /^数据来源[ ·]/.test(ref.title)
}

function isCase(report: ResearchReport) {
  // Legacy topic reports didn't carry sample metadata. Only infer it from
  // their unambiguous, program-generated observation counter.
  const first=report.metrics[0]
  return report.caseStudy ?? (report.skill.kind==='topic' && !!first &&
    ['语境支持','文字命中'].includes(first.label) && /^[012]\s*条$/.test(first.value))
}

function Coverage({ report }: { report: ResearchReport }) {
  const c = report.coverage
  if (!c) return null
  return <div className="rp-coverage">
    <b>样本范围</b>
    <span>{fmt.format(c.total)} 条非系统消息</span>
    <span>{fmt.format(c.readable)} 条可读文字</span>
    <span>{report.mode === 'local' || (!report.mode && !report.reviewed)
      ? fmt.format(c.keywordHits)+' 条候选'
      : fmt.format(c.batches)+' 批覆盖 '+fmt.format(c.reviewed)+' 条'}</span>
    {report.mode !== 'local' && report.reviewed && <span>{fmt.format(c.merged)} {report.skill.intent==='behavior'?'件相似的事':'条相关记录'}</span>}
  </div>
}

function Citation({ source, number }: { source: ResearchReference; number: number }) {
  const href = referenceURL(source.url)
  const doi = href && /^https:\/\/(?:dx\.)?doi\.org\//i.test(href) ? href.replace(/^https:\/\/(?:dx\.)?doi\.org\//i,'') : undefined
  return <div className="rp-reference">
    <b>[{number}]</b>
    <div>
      {href ? <a href={href} target="_blank" rel="noopener noreferrer">{source.title}</a> : source.title}
      {doi && !source.title.includes(doi) && <span className="rp-doi"> DOI {doi}</span>}
      {source.note && <p>{source.note}</p>}
    </div>
  </div>
}

// Keep the run history outside the measuring / export trees. Expanding it
// should never change the pagination of a saved issue.
function ResearchTrail({report}:{report:ResearchReport}) {
  const study = report.investigation
  if (!study) return null
  const count = new Set(study.chapters.flatMap(c=>c.points.map(p=>p.id))).size
  return <details className="rp-trail" data-private="">
    <summary>研究过程 <span>{study.chapters.length} 个主题 · {fmt.format(count)} 条章节原话 · {fmt.format(study.calls)} 次模型请求</span></summary>
    <div>
      {study.fallback && <p>{study.fallback}</p>}
      {!!study.questions?.length&&<>
        <b>本次调查的问题</b>
        <ol>{study.questions.map((q,i)=><li key={i}>{q}</li>)}</ol>
        <b>取材与写作记录</b>
      </>}
      {!!study.trace.length && <ol>{study.trace.map((item,i)=><li key={i}>{item}</li>)}</ol>}
      <small>估算输入约 {fmt.format(study.tokens)} tokens，实际用量以模型服务账单为准。</small>
    </div>
  </details>
}

function chapterBlocks(chapter:ResearchChapter, report:ResearchReport, onOpenChat:Props['onOpenChat']) {
  const {contactName} = report
  const gaming = /王者荣耀|游戏|开黑|排位|电竞|对局/.test(report.skill.goal+' '+chapter.title)
  const points = [...new Map(chapter.points.map(point=>[point.id,point])).values()]
    .sort((a,b)=>a.at.localeCompare(b.at))
  const pair = chapter.compare
  const interval = pair && pair[0] !== pair[1] && pair.every(id=>points.some(p=>p.id===id))
    ? chapter.interval : undefined
  const blocks:ReactNode[] = []
  for(let offset=0;offset<points.length;offset+=5) {
    blocks.push(<aside className="rp-timeline" data-private="">
      <header>
        <b>{short(chapter.title,28)}{offset>0?'（续）':''}</b>
        <span>点选回看原话 · {points.length} 条</span>
      </header>
      <ol>
        {points.slice(offset,offset+5).map(p=><li key={p.id}>
          <button type="button" onClick={()=>onOpenChat(p.id)} title="回到这条消息所在的对话"
            className={(interval && pair?.includes(p.id)?'rp-anchor ':'')+(p.sender==='self'?'rp-self':'rp-other')}>
            <time dateTime={p.at}>{p.at.slice(0,19).replace('T',' ')}</time>
            <b>{p.sender==='self'?'我':short(contactName,8)}</b>
            <span>{short(p.text,62)}</span>
            <ChevronRight size={13}/>
          </button>
        </li>)}
      </ol>
      {interval && !offset && <p>标记的两条消息相隔 <b>{interval}</b>。按原消息时间在本机计算，仅表示发言间隔，不能据此推算{gaming?'游戏时长':'实际活动时长'}。</p>}
    </aside>)
  }
  return blocks
}

function informativeChart(chart:ResearchChart) {
  const {labels, series} = chart
  if (!labels.length || !series.length || labels.length*series.length<2) return false
  if (!series.every(s=>s.values.length===labels.length && s.values.every(v=>Number.isFinite(v) && v>=0))) return false
  if (!series.some(s=>s.values.some(v=>v>0))) return false
  // A trend with observations in only one time bucket suggests a trajectory
  // the data cannot establish. Keep counts in the table in that case.
  return chart.type!=='line' || labels.filter((_,i)=>series.some(s=>s.values[i]>0)).length>1
}

// Keep source material one click away without pushing the next figure onto
// another page. The sharing edition has neither this button nor the dialog.
function ChapterSources({chapter,report,onOpenChat}:Props&{chapter:ResearchChapter}) {
  const dialog=useRef<HTMLDialogElement>(null)
  const total=new Set(chapter.points.map(p=>p.id)).size
  if(!total)return null
  return <div data-private="" className="rp-chapter-link">
    <button type="button" aria-haspopup="dialog" onClick={()=>dialog.current?.showModal()}>
      <BookOpenText size={14}/>回看 {total} 条原话
    </button>
    <dialog ref={dialog} className="rp-source-dialog" aria-label={'相关聊天 · '+chapter.title}
      onClick={e=>{if(e.target===e.currentTarget)dialog.current?.close()}}>
      <div>
        <button type="button" className="rp-close-sources" aria-label="关闭相关聊天" onClick={()=>dialog.current?.close()}><X size={18}/></button>
        {chapterBlocks(chapter,report,id=>{dialog.current?.close();onOpenChat(id)}).map((b,i)=><div key={i}>{b}</div>)}
      </div>
    </dialog>
  </div>
}

export function makeBlocks(report: ResearchReport, onOpenChat?: Props['onOpenChat'], openEvents?: (filter:EventFilter)=>void) {
  const draft=draftReason(report)
  const blocks: Block[] = []
  const add = (content: ReactNode) => blocks.push({ content })
  const papers = report.references.filter(r=>!isArchive(r))
  const archives = report.references.filter(isArchive)
  const prose = (text:string) => annotated(text, papers)
  const small = isCase(report)
  const study=report.layout&&(!small||report.layout.findings?.length)?arrangeFigures(report):undefined
  const chapters = onOpenChat ? report.investigation?.chapters ?? [] : []
  const presented = new Set<number>()
  function attachChapter(index?:number) {
    if (!onOpenChat || index === undefined || !chapters[index] || presented.has(index)) return
    presented.add(index)
    chapterBlocks(chapters[index],report,onOpenChat).forEach(add)
  }
  const mode = draft ? '统计底稿' : report.mode === 'paper' ? '论文研究' : report.mode === 'deep' ? '深度分析'
    : report.reviewed ? 'AI 语境复核' : '本机统计'
  const abstract = draft ? [] : chunks(report.abstract, 280)
  add(<header className="rp-title">
    {small && <div className="rp-case-title">个案观察</div>}
    <h2 className="rp-headline">{report.title}</h2>
    <p>{onOpenChat && <b className="rp-byline" data-private="">我与{report.contactName}<span>·</span></b>}
      {report.start.replaceAll('-', '.')} — {report.end.replaceAll('-', '.')}<span>·</span>
      {!report.coverage && <>{fmt.format(report.messageCount)} 条消息<span>·</span></>}
      {mode}{report.ai ? ' · AI 撰写' : ''}{report.demo ? ' · 虚构样本' : ''}</p>
    <div className="rp-abstract">{draft
      ? <><b>{draft==='insufficient'?'证据不足':'正文未完成'}</b>以下材料仅供核对，尚未形成研究结论。</>
      : <><b>摘要</b>{prose(abstract[0] ?? '')}</>}</div>
    {study&&report.coverage?<p className="rp-sample">
      {fmt.format(report.coverage.total)} 条非系统消息　·　{fmt.format(report.coverage.readable)} 条可读文字
      {report.reviewed&&report.coverage.reviewed<report.coverage.readable&&<>　·　已读 {fmt.format(report.coverage.reviewed)} 条</>}
      {report.ai&&report.reviewed&&!report.metrics.length&&<>　·　归并后 {fmt.format(report.coverage.merged)} 条主题线索</>}
    </p>:<Coverage report={report}/>}
  </header>)
  for (const part of abstract.slice(1)) add(<p className="rp-prose">{prose(part)}</p>)
  const phrases=report.investigation?.phraseMetrics
  if(!draft&&onOpenChat&&phrases?.some(m=>m.phrase))add(<PhraseTable metrics={phrases}/>)
  const metrics=small ? [] : report.metrics
  // Keep a fifth metric off a row of its own. Each row is a separate unit for
  // pagination and can be reflowed as a pair of columns on small screens.
  for (let i=0; i<metrics.length;) {
    const width = Math.ceil((metrics.length-i) / Math.ceil((metrics.length-i)/4))
    add(<dl className="rp-totals">{metrics.slice(i,i+width).map((m, j) =>
      <div key={j}><dt>{m.label}</dt><dd>{m.value}</dd>{m.detail && <small>{m.detail}</small>}</div>)}</dl>)
    i+=width
  }
  let index = 0
  const charts=small||study ? [] : report.charts.filter(informativeChart)
  let figureNo=1,tableNo=1
  function illustrate(i:number) {
    const slot=study?.[i]
    if(!slot)return
    if(!draft&&slot.findings.length){
      const number=tableNo++
      const title=report.sections[i].heading
      for(let offset=0;offset<slot.findings.length;){
        // Split only between facts. A continuation keeps its headers, title
        // and table number, even when it lands on the next printed page.
        const rows=slot.findings.slice(offset,offset+5)
        let weight=0
        const split=rows.findIndex(row=>{
          weight+=Math.max(row.dates.length,Math.ceil(row.subject.length/9),Math.ceil(row.finding.length/25))
          return weight>15
        })
        if(split>=0)rows.length=Math.max(1,split)
        add(<FindingTable title={title} rows={rows} number={number} continued={offset>0} onOpenChat={onOpenChat}/>)
        offset+=rows.length
      }
    }
    for(const m of slot.moments)add(<MomentStrip moment={m}/>)
    for(const group of slot.rows){
      add(<FigureRow group={group} number={figureNo}/>)
      figureNo+=group.length
      const note=group.find(g=>g.note)?.note
      if(note)add(<aside className="rp-reading">{prose(note)}</aside>)
    }
    for(const t of slot.tables)add(<StudyTable table={t} number={tableNo++}/>)
  }
  let nextChart=0
  const figurePair=()=>{
    const group=charts.slice(nextChart,nextChart+2)
    if (!group.length) return
    add(<div className="rp-figures">{group.map((chart,i)=>
      <Plot key={i} chart={chart} number={nextChart+i+1}/>)}</div>)
    nextChart+=group.length
  }
  const sections=draft?[]:report.sections
  for (const [sectionIndex,s] of sections.entries()) {
    const chapter=study&&s.chapterIndex!==undefined&&!presented.has(s.chapterIndex)?chapters[s.chapterIndex]:undefined
    const paragraphs = s.paragraphs.flatMap(p => chunks(p))
    const groups: string[][] = []
    for (const p of paragraphs) {
      const last = groups.at(-1)
      if (last && last.join('').length + p.length <= 390 && last.length < 5) last.push(p)
      else groups.push([p])
    }
    if(!groups.length)groups.push([])
    groups.forEach((g, j) => add(<section>
      {!j&&chapter&&onOpenChat&&<ChapterSources report={report} chapter={chapter} onOpenChat={onOpenChat}/>}
      {j === 0 && <Heading index={++index}>{s.heading}</Heading>}
      <div className={'rp-prose' + (g.join('').length > 56 ? ' rp-columns' : '')}>
        {g.map((p, k) => <p key={k}>{prose(p)}</p>)}
      </div>
    </section>))
    illustrate(sectionIndex)
    if(chapter&&s.chapterIndex!==undefined)presented.add(s.chapterIndex)
    attachChapter(s.chapterIndex)
    if(!study)figurePair()
  }
  if(!sections.length)illustrate(0)
  while (nextChart<charts.length) figurePair()
  // A manual edit or an older writer may have left a section unlinked.
  // Keep the source trail, but avoid guessing which paragraph it belongs to.
  chapters.forEach((_,i)=>attachChapter(i))
  const table = report.table
  const topic=report.skill.kind==='topic' && report.reviewed && !!report.coverage
  const linked=topic && openEvents && !!report.events?.length
  const sides=('both'===report.skill.focus || !report.skill.focus) ? ['self','other'] as const : [report.skill.focus]
  const cellValue=(row:string[],column:number)=>{
    const sender=sides[column-1]
    if(linked && report.skill.intent==='behavior' && column===sides.length+1 && Number(row[column])>0)
      return <button className="rp-evidence-link" type="button" title={'查看「'+row[0]+'」的反例'}
        onClick={()=>openEvents({dimension:row[0],stance:'counter'})}>{row[column]}</button>
    if(!linked || !sender || !(Number(row[column])>0)) return row[column]
    return <button type="button" className="rp-evidence-link"
      title={'查看'+(sender==='self'?'我':'对方')+'的「'+row[0]+'」原话'}
      onClick={()=>openEvents({dimension:row[0],sender,stance:'support'})}>{row[column]}</button>
  }
  if(topic && !small && researchFamily(report.skill)==='preference') {
    const totals=new Map(table.rows.map(([label,...cells])=>[label,cells.slice(0,-1).reduce((sum,value)=>sum+Number(value),0)]))
    const positive=totals.get('明确喜欢'),negative=totals.get('明确不喜欢'),once=totals.get('当次选择')
    if(positive && negative && once) add(<p className="rp-insight">
      明确说喜欢或不喜欢的有 <b>{fmt.format(positive+negative)}</b> 件。另有 <b>{fmt.format(once)}</b> 件只记录了当时怎么选，不能据此认定是长期偏好。
    </p>)
  }
  // A continued table repeats the column labels, never a naked row at the top
  // of a page. Long category names and detailed rows consume additional space.
  for (let i=0; !small && i<table.rows.length;) {
    const rows=table.rows.slice(i,i+8)
    let weight=0
    const split=rows.findIndex(row=>{
      weight+=Math.max(1,...row.map(cell=>Math.ceil(Array.from(cell).length/11)))
      return weight>14
    })
    if(split!==-1) rows.length=Math.max(1,split)
    add(<table className="rp-table">
      <caption><b>Table {tableNo}</b>{table.title}{i>0 && '（续）'}{linked&&'　·　点数字查看对应原话'}</caption>
      <thead><tr>{table.headers.map((cell, j) => <th key={j} scope="col">{cell}</th>)}</tr></thead>
      <tbody>{rows.map((row, k) => <tr key={k}>{row.map((cell, j) =>
        j ? <td key={j}>{cellValue(row,j)}</td> : <th key={j} scope="row">{cell}</th>)}</tr>)}</tbody>
    </table>)
    i+=rows.length
  }
  if(!small && topic && table.rows.length && report.skill.intent!=='behavior' && onOpenChat && report.events) {
    const repeated=returningSubjects(report.events)
    const showDate=(event:ResearchEvent)=><button type="button" className="rp-evidence-link" title={event.label+' · '+event.reason}
      onClick={()=>onOpenChat(event.id)}>{event.at.slice(2,10).replaceAll('-','.')}</button>
    if(repeated.length) add(<table className="rp-table rp-returning" data-private="">
      <caption><b>Table {tableNo+1}</b>隔天又提起的事{repeated.length>6?'（按天数取前六项）':''}　·　点日期对照原话</caption>
      <thead><tr>{['谈到的事','发言人','天数','首次','最近'].map(h=><th scope="col" key={h}>{h}</th>)}</tr></thead>
      <tbody>{repeated.slice(0,6).map(({first,last,days},i)=><tr key={i}>
        <th scope="row" title={first.subject}>{short(first.subject,18)}</th><td>{first.sender==='self'?'我':'对方'}</td>
        <td>{days}</td><td>{showDate(first)}</td><td>{showDate(last)}</td>
      </tr>)}</tbody>
    </table>)
  }
  const linkedIds = new Set(chapters.flatMap(c=>c.points.map(p=>p.id)))
  // Behaviour studies cite [S1], [S2] in the order of the original excerpts.
  // Keep that index stable even when one of them also appears on a timeline.
  const evidence = report.skill.intent==='behavior' ? report.evidence : report.evidence.filter(e=>!linkedIds.has(e.id))
  for (let i = 0; i < evidence.length; i += 2) {
    add(<section>{i === 0 && <Heading index={++index}>{report.skill.intent==='behavior'?'原始研究材料':small?'当时的对话':'从对话里摘下的几句'}</Heading>}
      <div className="rp-quotes">{evidence.slice(i, i + 2).map((e, k) => {
        const turns=onOpenChat&&report.skill.intent==='behavior'?report.materials?.find(m=>m.id===e.id)?.turns:undefined
        const text = <><span className="rp-quote-meta"><b>{report.skill.intent==='behavior'?'[S'+(i+k+1)+'] '+e.label:e.sender === 'other' ? report.contactName : '我'}</b>
          {e.at && <time>{e.at.slice(0, 16).replace('T', ' ')}</time>}{onOpenChat && <ChevronRight size={14}/>}</span>
          {turns&&turns.length>1?turns.map((turn,t)=><span key={t} className="rp-quote-text"><b>{turn.sender==='self'?'我':report.contactName}　</b>{short(turn.text,65)}</span>):
            <span className="rp-quote-text">{short(e.text, small?140:90)}</span>}
          <small>{report.skill.intent==='behavior'?(turns&&turns.length>1?'查看当时的对话':e.sender==='self'?'我':report.contactName):e.label}</small></>
        return <blockquote key={k}>{onOpenChat
          ? <button type="button" onClick={() => onOpenChat(e.id)} title="跳转到原始聊天">{text}</button>
          : <div>{text}</div>}</blockquote>
      })}</div>
    </section>)
  }
  const closing=draft?[]:chunks(report.conclusion)
  const personal=study&&/[你我]/.test(report.conclusion)&&report.skill.style!=='academic'
  for (const [n, p] of closing.entries()){
    const line=personal&&n===closing.length-1?p.match(/(?<=[。！？])([^。！？]{6,46}[。！？])$/u)?.[0]:undefined
    add(<section>
      {!n && <Heading index={++index}>{small?'这段对话能说明什么':personal?'写在最后':'讨论与结语'}</Heading>}
      <div className="rp-letter"><p>{prose(line?p.slice(0,-line.length):p)}</p>
        {line&&<p className="rp-signoff">{prose(line)}</p>}
      </div>
    </section>)
  }
  const methods=chunks(report.method,430)
  const limits=chunks(report.limitations,430)
  for(let i=0;i<Math.max(methods.length,limits.length);i++) add(<section className="rp-notes">
    {methods[i] && <div><h4>研究方法{i>0?'（续）':''}</h4><p>{prose(methods[i])}</p></div>}
    {limits[i] && <div><h4>阅读限制{i>0?'（续）':''}</h4><p>{prose(limits[i])}</p></div>}
  </section>)
  for(let i=0;i<papers.length;) {
    const online=papers[i].source==='crossref'
    const first=i
    while(i<papers.length && (papers[i].source==='crossref')===online && i-first<(online?3:2)) i++
    add(<section className="rp-references">
      <h4>{online?'延伸阅读 · Crossref 题录':first===0?'参考文献':'参考文献（续）'}</h4>
      {papers.slice(first,i).map((source,j)=><Citation key={j} source={online?{...source,note:undefined}:source} number={first+j+1}/>)}
    </section>)
  }
  if(archives.length || report.literatureNote) add(<section className="rp-origin">
    {report.literatureNote && <p>{report.literatureNote}</p>}
    {archives.map((r,i)=><p key={i}>{r.title}</p>)}
  </section>)
  return blocks
}

const pageBudget = 114
const offset = 2.55

// The same print-width layout is measured in the background, so page numbers
// and PNG selection don't change when a user opens the reader on their phone.
function paginate(heights: number[]) {
  const pages: number[][] = []
  let used = 0
  const size = (indices: number[]) => indices.reduce((s, i) => s + heights[i] + offset, -offset)
  heights.forEach((height, i) => {
    if (!pages.length || used + offset + height > pageBudget) {
      pages.push([])
      used = -offset
    }
    pages.at(-1)!.push(i)
    used += offset + height
  })
  for (let i = pages.length - 1; i > 0; i--) {
    const prev = pages[i - 1]
    const last = pages[i]
    while (prev.length > 1 && size(last) < pageBudget * .69) {
      const move = heights[prev.at(-1)!] + offset
      if (size(last) + move > pageBudget || size(prev) - move < size(last)) break
      last.unshift(prev.pop()!)
    }
  }
  return pages
}

function Issue({ report, sharing, paperRef, onOpenChat, onPages, openEvents, theme }: {
  theme:PaperThemeId
  report: ResearchReport; sharing: boolean; paperRef?: Ref<HTMLDivElement>; onOpenChat?: Props['onOpenChat']; onPages?: (n: number) => void; openEvents?:(filter:EventFilter)=>void
}) {
  const blocks = useMemo(() => makeBlocks(report, onOpenChat, openEvents), [report, onOpenChat, openEvents])
  const [layout, setLayout] = useState<number[][]>([])
  const measure = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    let mounted = true
    const update = () => {
      const probe = measure.current
      if (!probe || !mounted) return
      const width = probe.getBoundingClientRect().width
      if (!width) return
      const sizes = Array.from(probe.children, el => el.getBoundingClientRect().height / width * 100)
      const pages = paginate(sizes)
      setLayout(pages)
      onPages?.(pages.length)
    }
    update()
    void document.fonts.ready.then(update)
    return () => { mounted = false }
  }, [blocks, onPages,theme])
  const pageClass='rp-pages rp-theme-'+theme+(report.layout?' rp-study':'')
  const block = (i: number) => <div className="rp-block" key={i}>{blocks[i]?.content}</div>
  return <>
    <div className="rp-probe" aria-hidden="true" inert>
      <div className={pageClass} ref={measure}>{blocks.map((_, i) => block(i))}</div>
    </div>
    <div ref={paperRef} className={pageClass + (sharing ? ' rp-sharing' : '') + (isCase(report) ? ' rp-vignette' : '')}>
      {layout.map((indices, i) => <article className="rp-sheet" key={i}>
        <header className="rp-running"><span>Between Us</span>
          <span>我与{report.contactName}　/　{report.start.slice(0, 4)}{report.end.slice(0, 4) === report.start.slice(0, 4) ? '' : ' — ' + report.end.slice(0, 4)}</span>
        </header>
        <div className="rp-content">{indices.map(block)}</div>
        <footer><span>wejourney　·　私人聊天观察</span><i>{pad(i + 1)}</i><span>{draftReason(report)?'统计底稿':sharing ? '分享版' : '个人版'}　/　共 {layout.length} 页</span></footer>
      </article>)}
    </div>
  </>
}

export default function Paper({ report, onOpenChat }: Props) {
  const draft=draftReason(report)
  const [previewing, setSharing] = useState(false)
  const sharing=previewing&&!draft
  const [withQuotes, setWithQuotes] = useState(false)
  const [showIndex,setShowIndex] = useState<EventFilter>()
  const [index, choosePage] = useState(0)
  const [count, setCount] = useState(0)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const pages = useRef<HTMLDivElement>(null)
  const [theme,setTheme]=useState(readPaperTheme)
  const {adjusted,keys,layout,change}=useEdition(report)
  const edition = useMemo(() => sharing ? sharingReport(adjusted, withQuotes) : adjusted, [adjusted, sharing, withQuotes])
  const selected = Math.min(index, Math.max(0, count - 1))
  function preview(value: boolean) {
    if (value && draft) return
    setSharing(value)
    setShowIndex(undefined)
    setWithQuotes(false)
    setNotice('')
    choosePage(0)
  }
  async function save(format: 'html' | 'png' | 'pdf') {
    if (!sharing || draft || !pages.current || busy) return
    setBusy(true)
    setNotice('')
    try {
      if (format === 'html') savePaperHTML(pages.current)
      else if (format === 'png') await savePaperPNG(pages.current, selected)
      else await printPaper(pages.current)
    } catch (error) {
      setNotice(error instanceof Error ? error.message : '导出失败，请重试。')
    } finally { setBusy(false) }
  }
  return <div className="rp-reader">
    <div className="rp-controls">
      {!draft && <div className="rp-switch" role="group" aria-label="阅读版本">
        <button type="button" disabled={busy} aria-pressed={!sharing} onClick={() => preview(false)}>个人版</button>
        <button type="button" disabled={busy} aria-pressed={sharing} onClick={() => preview(true)}>分享预览</button>
      </div>}
      <PaperTheme value={theme} onChange={setTheme} disabled={busy}/>
      {layout&&<FigurePicker layout={layout} keys={keys} change={next=>{change(next);choosePage(0)}} disabled={busy}/>}
      {!sharing && !!report.events?.length && <button type="button" className="button rp-open-index" onClick={()=>setShowIndex({})}>
        <BookOpenText size={16}/>事件与原话 <small>{fmt.format(report.events.length)}</small></button>}
      {!sharing && !report.events?.length && !!report.evidence.length && <span>点引文可回到原始聊天</span>}
      {!sharing && report.repaired && <span>已修正写作格式</span>}
      {!sharing && !draft && <button type="button" className="button rp-export" onClick={() => preview(true)}><Download size={16}/>导出报告</button>}
      {sharing && <>
        <button type="button" className="button" disabled={busy || !count} onClick={() => void save('html')}><FileCode2 size={16}/>离线 HTML</button>
        <button type="button" className="button" disabled={busy || !count} onClick={() => void save('pdf')}><Printer size={16}/>打印 / PDF</button>
        <div className="rp-png">
          <select aria-label="导出图片页码" value={selected} onChange={e => choosePage(Number(e.target.value))}>
            {Array.from({ length: count }, (_, i) => <option key={i} value={i}>第 {i + 1} 页</option>)}
          </select>
          <button type="button" className="button" disabled={busy || !count} onClick={() => void save('png')}><Download size={15}/>PNG</button>
        </div>
      </>}
    </div>
    {sharing && <div className="rp-privacy">
      {!!report.evidence.length && <label><input type="checkbox" checked={withQuotes} disabled={busy} onChange={e => { setWithQuotes(e.target.checked); choosePage(0) }}/>附上聊天摘录</label>}
      <span>{withQuotes ? '将包含摘录，隐藏昵称和消息时间。' : '分享版已隐藏聊天摘录、好友昵称和调查过程。'}导出前请检查正文中的个人信息。</span>
    </div>}
    {notice && <p role="alert">{notice}</p>}
    {!sharing && report.investigation && <ResearchTrail report={report}/>}
    {!sharing && showIndex && <EventIndex initial={showIndex} report={report} onOpenChat={onOpenChat} onClose={()=>setShowIndex(undefined)}/>}
    <div className="rp-desk">
      <Issue report={edition} theme={theme} paperRef={pages} sharing={sharing} onOpenChat={sharing ? undefined : onOpenChat} openEvents={sharing?undefined:setShowIndex} onPages={setCount} />
    </div>
  </div>
}
