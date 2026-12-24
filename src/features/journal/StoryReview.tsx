import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, ChevronDown, PencilLine, X } from 'lucide-react'
import type { JournalJob, JournalSelection } from '../../domain/journalJobs'
import { collectedEventIds } from '../../domain/contactEvents'
import { estimateChosenStories } from '../../domain/journalEstimate'
import { formatWorkEstimate } from '../../domain/workEstimate'
import type { Message } from '../../domain/types'
import type { JournalDraft } from './draft'
import './journal-actions.css'

type Mode=JournalSelection['mode']|'skip'
type Choice={mode:Mode;title?:string}
const kinds={plan:'约定',deep_talk:'谈心',favor:'照顾与帮助',ordinary:'日常'}
const states={discussed:'聊过的计划',postponed:'暂时搁置',happened:'已发生',unclear:'待确认'}
const modes:Mode[]=['image','text','skip']
const labels={image:'图文',text:'纯文字',skip:'跳过'}
const key=(id:string)=>'wejourney.journal.choices.'+id
export function clearChoices(id:string){try{localStorage.removeItem(key(id))}catch{/* optional */}}

export default function StoryReview({job,book,byId,images,preferImage,close,submit,busy,error,parallel=3}:{
  parallel?:number
  job:JournalJob;book:JournalDraft;byId:Map<string,Message>;images:boolean;preferImage:boolean
  close:()=>void;submit:(choices:JournalSelection[])=>void;busy:boolean;error:string
}){
  const ref=useRef<HTMLDialogElement>(null)
  const max=job.maxEvents??60
  const candidates=job.candidates??[]
  const existing=useMemo(()=>collectedEventIds(job.contact.id,book.sections,candidates),[job.contact.id,book.sections,candidates])
  const [choices,setChoices]=useState<Record<string,Choice>>(()=>{
    let stored:Record<string,Choice>={}
    try{stored=JSON.parse(localStorage.getItem(key(job.id))||'{}')??{}}catch{/* a fresh selection */}
    let count=0
    return Object.fromEntries(candidates.map(c=>{
      const old=stored[c.id]
      const mode=existing.has(c.id)||count>=max?'skip':modes.includes(old?.mode)?old.mode:images&&preferImage?'image':'text'
      if(mode!=='skip')count++
      return [c.id,{mode:mode==='image'&&!images?'text':mode,title:typeof old?.title==='string'?old.title:undefined}]
    }))
  })
  const [onlySelected,setOnlySelected]=useState(false)
  const [query,setQuery]=useState('')
  const [rename,setRename]=useState('')
  const [direction,setDirection]=useState<'rank'|'date'>('rank')
  useEffect(()=>{const dialog=ref.current!;dialog.showModal();return ()=>dialog.close()},[])
  useEffect(()=>{try{localStorage.setItem(key(job.id),JSON.stringify(choices))}catch{/* in-memory choices remain */}},[job.id,choices])
  const selected:JournalSelection[]=candidates.flatMap(c=>{
    const {mode,title}=choices[c.id]
    if(mode==='skip'||existing.has(c.id))return []
    return [{eventId:c.id,mode,...(title?.trim()&&title.trim()!==c.title?{title:title.trim()}: {})}]
  })
  const toDraw=selected.filter(c=>c.mode==='image').length
  const dated=useMemo(()=>new Map(candidates.map(c=>[c.id,c.sourceIds.flatMap(id=>byId.get(id)??[]).sort((a,b)=>a.at.localeCompare(b.at))])),[byId,candidates])
  const rows=candidates.filter(c=>(!onlySelected||choices[c.id].mode!=='skip')&&
    (rename===c.id||[c.title,c.summary,kinds[c.category],choices[c.id].title].join(' ').toLowerCase().includes(query.trim().toLowerCase())))
  const filtered=rows.length!==candidates.length
  const editable=rows.some(c=>!existing.has(c.id))
  const allUsed=candidates.length>0&&candidates.every(c=>existing.has(c.id))
  const quotaFull=selected.length>=max&&candidates.some(c=>!existing.has(c.id)&&choices[c.id].mode==='skip')
  if(direction==='date')rows.sort((a,b)=>(dated.get(a.id)?.[0]?.at??'').localeCompare(dated.get(b.id)?.[0]?.at??''))
  function update(id:string,value:Partial<Choice>){setChoices(old=>({...old,[id]:{...old[id],...value}}))}
  function bulk(mode:Mode){
    const next={...choices}
    let n=selected.length
    for(const c of rows){
      if(existing.has(c.id))continue
      const was=next[c.id].mode!=='skip'
      if(!was&&mode!=='skip'&&n>=max)continue
      n+=Number(mode!=='skip')-Number(was)
      next[c.id]={...next[c.id],mode}
    }
    setChoices(next)
  }
  return <dialog ref={ref} className="wj-action wj-review" aria-label="回忆册选材清单" onCancel={e=>{e.preventDefault();if(!busy)close()}}>
    <header><div><small>回忆册　/　选材清单</small><h2>把哪些故事写进书里？</h2></div>
      <button type="button" className="wj-icon" disabled={busy} onClick={close} aria-label="稍后选择"><X size={19}/></button></header>
    <p className="wj-review-meta"><span>{job.contact.name}</span><span>{job.range.start} 至 {job.range.end}</span><span>找到 {candidates.length} 件事</span></p>
    <div className="wj-review-tools">
      <input type="search" aria-label="搜索故事" value={query} onChange={e=>setQuery(e.target.value)} placeholder="搜索故事或关键词"/>
      <select value={direction} aria-label="清单排序" onChange={e=>setDirection(e.target.value==='date'?'date':'rank')}><option value="rank">推荐顺序</option><option value="date">时间顺序</option></select>
      <label><input type="checkbox" checked={onlySelected} onChange={e=>setOnlySelected(e.target.checked)}/>只看已选</label>
    </div>
    <div className="wj-review-bulk">本次最多选 {max} 件{filtered?' · 仅更改筛选出的 '+rows.length+' 件':''}
      <div>{modes.map(mode=><button type="button" key={mode} disabled={busy||!editable||mode==='image'&&!images} onClick={()=>bulk(mode)}>{mode==='skip'?'清空选择':'全选'+labels[mode]}</button>)}</div>
    </div>
    <div className="wj-review-items">
      {rows.map(c=>{
        const {mode,title}=choices[c.id],sources=dated.get(c.id)??[],used=existing.has(c.id)
        const label=title?.trim()||c.title
        const start=sources[0]?.at.slice(0,10),end=sources.at(-1)?.at.slice(0,10)
        return <article key={c.id} className={mode==='skip'?'is-skip':''}>
          <div className="wj-review-main">
            <button type="button" className="wj-mark" role="checkbox" aria-checked={mode!=='skip'} aria-label={'收录'+label}
              disabled={used||busy||mode==='skip'&&selected.length>=max} onClick={()=>update(c.id,{mode:mode==='skip'?images&&preferImage?'image':'text':'skip'})}>
              {mode!=='skip'&&<Check size={14}/>}</button>
            <div><small>{start??'日期待核对'}{end&&end!==start?' 至 '+end:''}　·　{kinds[c.category]}　·　{used?'已收录':states[c.status]}</small>
              {rename===c.id?<input aria-label="故事标题" className="wj-rename" autoFocus maxLength={24} value={title??c.title}
                onChange={e=>update(c.id,{title:e.target.value})} onKeyDown={e=>{if(e.key==='Enter'&&!e.nativeEvent.isComposing)setRename('')}} onBlur={()=>setRename('')}/>:
                <button className="wj-story-title" type="button" title="修改标题" disabled={used||busy} onClick={()=>setRename(c.id)}>{label}{!used&&<PencilLine size={14}/>}</button>}</div>
            {!used&&<div className="wj-segments" role="group" aria-label={label}>{modes.map(value=>
              <button key={value} type="button" disabled={busy||value==='image'&&!images||value!=='skip'&&mode==='skip'&&selected.length>=max} aria-pressed={mode===value} onClick={()=>update(c.id,{mode:value})}>{labels[value]}</button>)}</div>}
          </div>
          <p>{c.summary}</p>
          {!!sources.length&&<details><summary>查看 {sources.length} 条原话 <ChevronDown size={13}/></summary>
            {sources.map(m=><div key={m.id} className="wj-review-line"><b>{m.sender==='self'?'我':job.contact.name}　{m.at.slice(5,16).replace('T',' ')}</b>{m.text}</div>)}</details>}
        </article>
      })}
      {!rows.length&&<p>没有符合筛选条件的故事。</p>}
    </div>
    {error&&<p role="alert">{error}</p>}
    <footer><div aria-live="polite"><b>已选 {selected.length} 件 · 预计配图 {toDraw} 张</b><small>
      {allUsed?'这些故事都已收录。可取消本次任务，换个日期再找。':quotaFull?'已达到本次上限，先跳过一件即可换选。':
        !images?'未配置生图服务，可先制作文字版。':toDraw?'按时间成册，配图将使用已允许的人物背景。':'仅为选中的故事写稿，按时间成册。'}
    </small>{!!selected.length&&<small className="wj-review-forecast">{formatWorkEstimate(estimateChosenStories(selected,candidates,byId,parallel))}</small>}</div>
      <button type="button" className="button" disabled={busy} onClick={close}>稍后选择</button>
      <button type="button" className="button accent-button" disabled={busy||!selected.length||selected.length>max} onClick={()=>submit(selected)}>{busy?'正在提交…':'开始制作回忆册'}</button></footer>
  </dialog>
}
