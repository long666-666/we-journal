import { useId, useMemo, useRef, useState } from 'react'
import { ChartNoAxesCombined, Check, X } from 'lucide-react'
import { defaultFigures, enrichReport } from '../../domain/research/layout'
import { analysisNames, type AnalysisKey, type ResearchReport, type StudyLayout } from '../../domain/research/types'

export const isAnalysisKey=(key:string):key is AnalysisKey=>Object.hasOwn(analysisNames,key)
const options=(layout:StudyLayout)=>[...layout.figures.map(f=>f.key),...(layout.moments.length?['moments']:[])].filter(isAnalysisKey)
const storageKey=(id:string)=>'wejourney.research.figures.v1.'+id
function readChoices(id:string) {
  try {
    const keys=JSON.parse(localStorage.getItem(storageKey(id))??'null')
    if(Array.isArray(keys))return keys.filter(k=>typeof k==='string'&&isAnalysisKey(k)) as AnalysisKey[]
  }catch{ /* Storage is optional for one-off reports. */ }
}

// Even when a report was produced by an older writer, formatting never
// re-reads it with the model. Only the checked observations are needed.
export function useEdition(report:ResearchReport){
  const source=useMemo(()=>enrichReport(report),[report])
  const [local,setLocal]=useState<{id:string;keys?:AnalysisKey[]}>()
  const layout=source.layout
  const keys=useMemo(()=>{
    if(!layout)return []
    const available=options(layout)
    const custom=local?.id===source.id?local.keys:readChoices(source.id)
    const chosen=custom?.filter(k=>available.includes(k))
    if(chosen?.length||custom?.length===0)return chosen??[]
    const suggested=defaultFigures(layout,source.skill,source.sections.length)
    return [...new Set([...source.sections.flatMap(s=>s.figureKeys??[]).filter(isAnalysisKey),...suggested])].filter(k=>available.includes(k))
  },[source,layout,local])
  const adjusted=useMemo(()=>{
    if(!layout)return source
    const selected=new Set<string>(keys)
    return {...source,layout:{
      figures:layout.figures.filter(f=>selected.has(f.key)),
      tables:layout.tables.filter(t=>t.headers.includes('可观察轮次')?selected.has('responses')||selected.has('spread'):selected.has('months')),
      moments:selected.has('moments')?layout.moments:[],
    }}
  },[source,layout,keys])
  function change(keys?:AnalysisKey[]){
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
  layout:StudyLayout;keys:AnalysisKey[];change:(next?:AnalysisKey[])=>void;disabled:boolean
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
            <span><b>{analysisNames[key]}</b>{selected&&<Check size={15}/>}</span>
            <small>{f?.title??'三句话之间，过了几秒？'}</small>
          </button>
        })}</div>
        <p>只显示本次数据能支持的图。勾选后自动分页，分享和导出沿用当前选择，无需再次调用模型。</p>
        <footer><button type="button" className="button" onClick={()=>change()}>恢复推荐</button>
          <button type="button" className="button" onClick={()=>dialog.current?.close()}>看报告</button></footer>
      </div>
    </dialog>
  </>
}
