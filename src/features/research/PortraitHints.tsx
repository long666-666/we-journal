import {useEffect, useRef, useState} from 'react'
import type { Contact, Message } from '../../domain/types'
import type { ResearchSkill } from '../../domain/research/types'
import { readBackground, writingScope, type BackgroundChoice, type WritingPermission } from '../../domain/research/portraitHints'

type Props = {
  skill:ResearchSkill; contact:Contact; messages:Message[]; start:string; end:string; demo:boolean
  onChange:(value?:WritingPermission)=>void; disabled?:boolean
}

// The parent keys this control by contact, date range and mode. Consent is
// local to this one request, including when reopening a report to rewrite it.
export default function PortraitHints({skill,contact,messages,start,end,demo,onChange,disabled}:Props) {
  const [enabled,setEnabled]=useState(false)
  const [items,setItems]=useState<BackgroundChoice[]>([])
  const [chosen,setChosen]=useState<BackgroundChoice[]>([])
  const [note,setNote]=useState('')
  const sequence=useRef(0)
  const scope={contactId:contact.id,start,end,demo,skillKey:writingScope(skill)}
  const read=()=>readBackground(skill,contact,messages,start,end,demo)
  useEffect(()=>()=>{sequence.current++;onChange(undefined)},[onChange])

  function select(next:BackgroundChoice[]) {
    setChosen(next)
    onChange(next.length?{...scope,count:next.length,refresh:async()=>{
      const latest=await read()
      return next.filter(item=>latest.some(row=>item.id===row.id&&item.summary===row.summary)).map(row=>row.summary)
    }}:undefined)
  }
  async function toggle(yes:boolean){
    const serial=++sequence.current
    setEnabled(yes);setItems([]);select([])
    if(!yes)return
    setNote('正在本机查找相关称呼、关系和内部梗…')
    onChange({...scope,count:0,loading:true,refresh:async()=>[]})
    try{
      const rows=await read()
      if(sequence.current!==serial)return
      setItems(rows);select(rows)
      setNote(rows.length?'':'本次没有符合条件的背景，仍可直接写作。')
    }catch{
      if(sequence.current!==serial)return
      onChange(undefined)
      setNote('暂时无法读取本机画像，本次可不带背景继续。')
    }
  }
  return <div className="rs-portrait-hints">
    <label><input type="checkbox" checked={enabled} disabled={disabled} onChange={e=>void toggle(e.target.checked)}/>
      <strong>写作时参考人物画像</strong>{enabled&&!!items.length&&<small>已选 {chosen.length} 条</small>}</label>
    {enabled&&<div>
      <small>只把勾选的摘要交给写作和润色模型理解用词。可能包含起始日前的背景，不参与统计，也不附在报告里。</small>
      {note&&<small role="status">{note}</small>}
      {items.map(row=><label key={row.id}><input type="checkbox" disabled={disabled} checked={chosen.includes(row)}
        onChange={e=>select(e.target.checked?[...chosen,row]:chosen.filter(value=>value!==row))}/>
        <span>{row.summary}</span></label>)}
    </div>}
  </div>
}
