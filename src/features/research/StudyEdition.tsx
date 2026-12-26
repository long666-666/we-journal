import { useId, useMemo, useRef, useState } from 'react'
import { ChartNoAxesCombined, Check, X } from 'lucide-react'
import { defaultFigures, enrichReport } from '../../domain/research/layout'
import { researchFamily } from '../../domain/research/skills'
import { analysisNames, type AnalysisKey, type ResearchReport, type StudyLayout } from '../../domain/research/types'

export const isAnalysisKey=(key:string):key is AnalysisKey=>Object.hasOwn(analysisNames,key)
// Editorial controls stay out of the model's statistical method vocabulary.
const extraOptions={
  findings:['专题对照表','按章节展示有原话可查的发现，个人版可点日期回看。'],
  summary:['分类汇总表','按研究标签比较双方的记录数和涉及天数。'],
  monthlyTable:['月份明细表','对照每月的记录数、天数和提及最多的分类。'],
  responseTable:['回复明细表','对照双方在不同时间内接话的比例。'],
} as const
type EditionKey=AnalysisKey|keyof typeof extraOptions
type EditionMenu=StudyLayout&{summary?:boolean}
const tableKey=(headers:string[])=>headers.includes('可观察轮次')?'responseTable':'monthlyTable'
const options=(layout:EditionMenu)=>{
  const keys:EditionKey[]=[]
  if(layout.findings?.length)keys.push('findings')
  keys.push(...layout.figures.map(f=>f.key).filter(isAnalysisKey))
  if(layout.moments.length)keys.push('moments')
  if(layout.summary)keys.push('summary')
  for(const t of layout.tables)keys.push(tableKey(t.headers))
  return [...new Set(keys)]
}
const storageKey=(id:string)=>'wejourney.research.figures.v1.'+id
function readChoices(id:string) {
  try {
    const keys=JSON.parse(localStorage.getItem(storageKey(id))??'null')
    if(Array.isArray(keys))return keys.filter(k=>typeof k==='string'&&(isAnalysisKey(k)||Object.hasOwn(extraOptions,k))) as EditionKey[]
  }catch{ /* Storage is optional for one-off reports. */ }
}

export function editionDefaults(source:ResearchReport,layout:EditionMenu):EditionKey[]{
  const available=options(layout)
  if(!source.ai){
    const requested=defaultFigures(layout,source.skill)
    const local:AnalysisKey[]=['months','shared','mix']
    const keys:EditionKey[]=(requested.length?requested:local).filter(key=>available.includes(key))
    if(keys.includes('months')&&available.includes('monthlyTable'))keys.push('monthlyTable')
    if((keys.includes('responses')||keys.includes('spread'))&&available.includes('responseTable'))keys.push('responseTable')
    return keys
  }
  const keys:EditionKey[]=available.includes('findings')?['findings']:[]
  for(const s of source.sections)for(const k of s.figureKeys??[]){
    if(!isAnalysisKey(k)||!available.includes(k)||keys.includes(k)||k==='moments')continue
    if((k==='responses'||k==='spread')&&(keys.includes('responses')||keys.includes('spread')))continue
    if((k==='comparison'||k==='mix')&&(keys.includes('comparison')||keys.includes('mix')))continue
    keys.push(k)
  }
  return keys
}

// Even when a report was produced by an older writer, formatting never
// re-reads it with the model. Only the checked observations are needed.
export function useEdition(report:ResearchReport){
  const source=useMemo(()=>enrichReport(report),[report])
  const [local,setLocal]=useState<{id:string;keys?:EditionKey[]}>()
  const topic=source.ai&&researchFamily(source.skill)==='generic'
  const layout=useMemo<EditionMenu|undefined>(()=>{
    const summary=topic&&!source.caseStudy&&!!source.table.rows.length
    if(!source.layout&&!summary)return
    const linked=new Set(source.sections.map(s=>s.chapterIndex))
    const findings=source.ai?source.layout?.findings?.filter(t=>linked.has(t.chapter)):undefined
    return {...(source.layout??{figures:[],tables:[],moments:[]}),findings,summary}
  },[source,topic])
  const keys=useMemo(()=>{
    if(!layout)return []
    const available=options(layout)
    const custom=local?.id===source.id?local.keys:readChoices(source.id)
    if(custom)return [...new Set(custom.filter(k=>available.includes(k)))]
    return editionDefaults(source,layout)
  },[source,layout,local])
  const adjusted=useMemo(()=>{
    const selected=new Set<string>(keys)
    // Keep the category inventory available on request, not as the lede of
    // every story. The sample size and coverage stay visible in the header.
    const edition=topic?{...source,charts:[],metrics:[],
      table:selected.has('summary')?source.table:{...source.table,rows:[]}}:source
    if(!layout)return edition
    return {...edition,layout:{
      figures:layout.figures.filter(f=>selected.has(f.key)),
      tables:layout.tables.filter(t=>selected.has(tableKey(t.headers))),
      moments:selected.has('moments')?layout.moments:[],
      findings:selected.has('findings')?layout.findings:undefined,
    }}
  },[source,layout,keys,topic])
  function change(keys?:EditionKey[]){
    setLocal({id:source.id,keys})
    try {
      const key=storageKey(source.id)
      if(keys)localStorage.setItem(key,JSON.stringify(keys))
      else localStorage.removeItem(key)
    }catch{ /* Still use the selection for the current session. */ }
  }
  return {adjusted,layout,keys,change}
}

// Copy only publication fields. Never spread a private event or an API
// payload, including measurements intended only for the writing prompt.
export function publicLayout(layout:StudyLayout,mask:(s:string)=>string):StudyLayout{
  // Dates, bin edges and computed cells may match a numeric nickname. Keep
  // these machine-generated fields intact without exempting topic labels.
  const axis=(kind:string,s:string)=>(
    (kind==='calendar'&&/^\d{4}-\d\d-\d\d$/.test(s))||
    (kind==='area'&&/^\d\d\/\d\d$/.test(s))||
    (kind==='histogram'&&/^\d\d$/.test(s))||
    (kind==='curve'&&/^\d{1,3}(秒|分)$/.test(s))
  )?s:mask(s)
  return {
    findings:layout.findings?.filter(t=>Number.isInteger(t.chapter)&&t.chapter>=0).map(t=>({
      chapter:t.chapter,
      rows:t.rows.map(row=>({
        subject:mask(row.subject),finding:mask(row.finding),
        dates:[...new Set(row.dates.filter(d=>/^\d{4}-\d\d-\d\d$/.test(d)))],
      })).filter(row=>row.dates.length&&row.subject!=='〔隐去〕'&&row.finding!=='〔隐去〕'),
    })).filter(t=>t.rows.length>=2),
    figures:layout.figures.filter(f=>isAnalysisKey(f.key)).map(f=>({
      key:f.key,kind:f.kind,title:mask(f.title),unit:mask(f.unit),labels:f.labels.map(s=>axis(f.kind,s)),
      insight:mask(f.insight),caption:mask(f.caption),note:f.note&&mask(f.note),
      series:f.series.map(s=>({name:mask(s.name),values:s.values.map(Number)})),
      points:f.points?.map(([x,y])=>[Number(x),Number(y)]),
    })),
    tables:layout.tables.map(t=>({title:mask(t.title),headers:t.headers.map(mask),rows:t.rows.map(r=>r.map((s,i)=>
      t.headers[i]!=='最常聊的内容'&&/^(?:\d{4} \/ \d\d|\d{1,7}(?:\.\d+)?(?:%| 天)?)$/.test(s)?s:mask(s)))})),
    moments:layout.moments.filter(m=>Number.isInteger(m.chapter)&&m.turns.length===3&&
      m.turns.every(t=>Number.isFinite(t.seconds)&&t.seconds>=0&&t.seconds<=180)).map(m=>({
        chapter:m.chapter,guess:m.guess===true,crossedMidnight:m.crossedMidnight===true,
        turns:m.turns.map(t=>({sender:t.sender==='self'?'self':'other',seconds:t.seconds})),
      })),
  }
}

export function FigurePicker({layout,keys,change,disabled}:{
  layout:EditionMenu;keys:EditionKey[];change:(next?:EditionKey[])=>void;disabled:boolean
}){
  const dialog=useRef<HTMLDialogElement>(null)
  const heading=useId()
  const available=options(layout)
  if(!available.length)return null
  return <>
    <button type="button" className="button rp-chart-picker" aria-haspopup="dialog" disabled={disabled} onClick={()=>dialog.current?.showModal()}>
      <ChartNoAxesCombined size={16}/>图表编排 · {keys.length}
    </button>
    <dialog className="rp-theme-browser rp-chart-dialog" ref={dialog} aria-labelledby={heading}
      onClick={e=>{if(e.target===e.currentTarget)dialog.current?.close()}}>
      <div>
        <header><h3 id={heading}>图表编排</h3><button type="button" aria-label="关闭图表编排" onClick={()=>dialog.current?.close()}><X size={18}/></button></header>
        <div className="rp-chart-options">{available.map(key=>{
          const selected=keys.includes(key)
          const f=layout.figures.find(g=>g.key===key)
          return <button key={key} type="button" aria-pressed={selected}
            onClick={()=>change(selected?keys.filter(k=>k!==key):[...keys,key])}>
            <span><b>{!isAnalysisKey(key)?extraOptions[key][0]:key==='moments'?'摘录时间差':analysisNames[key]}</b>{selected&&<Check size={15}/>}</span>
            <small>{!isAnalysisKey(key)?extraOptions[key][1]:f?.title??'三条相关消息的发送间隔'}</small>
          </button>
        })}</div>
        <p>只显示本次数据能支持的图。勾选后自动分页，分享和导出沿用当前选择，无需再次调用模型。</p>
        <footer><button type="button" className="button" onClick={()=>change()}>恢复推荐</button>
          <button type="button" className="button" onClick={()=>dialog.current?.close()}>看报告</button></footer>
      </div>
    </dialog>
  </>
}
