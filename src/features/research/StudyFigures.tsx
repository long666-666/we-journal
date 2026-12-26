import { Fragment, type ReactNode } from 'react'
import type { FindingRow, ResearchMetric, ResearchReport, ResearchTable, StudyGraphic, StudyMoment } from '../../domain/research/types'
import StudyPlot from './StudyPlot'

const wideKeys=new Set(['months','sequence','calendar'])
// Chapter IDs survive reordering. Never attach a claim to a chapter based
// on its position, a pronoun in the text, or the amount of spare page space.
export function arrangeFigures(report:ResearchReport){
  const layout=report.layout!
  const slots=Array.from({length:Math.max(1,report.sections.length)},()=>({
    rows:[] as StudyGraphic[][],moments:[] as StudyMoment[],tables:[] as ResearchTable[],findings:[] as FindingRow[],
  }))
  const remaining=new Map(layout.figures.map(f=>[f.key,f]))
  for(const table of layout.findings??[]){
    const i=report.sections.findIndex(s=>s.chapterIndex===table.chapter)
    if(i>=0)slots[i].findings.push(...table.rows)
  }
  for(const m of layout.moments){
    const i=report.sections.findIndex(s=>s.chapterIndex===m.chapter)
    if(i>=0)slots[i].moments.push(m)
  }
  function assign(i:number,keys:string[]){
    const half:StudyGraphic[]=[]
    for(const key of keys){
      const f=remaining.get(key)
      if(!f)continue
      remaining.delete(key)
      if(wideKeys.has(f.key))slots[i].rows.push([f])
      else half.push(f)
    }
    for(let j=0;j<half.length;j+=2)slots[i].rows.push(half.slice(j,j+2))
  }
  report.sections.forEach((s,i)=>assign(i,s.figureKeys??[]))
  // A reader may have explicitly enabled an extra chart. Keep unbound
  // comparisons together after the prose, including in local-only reports.
  assign(slots.length-1,[...remaining.keys()])
  for(const table of layout.tables){
    const match=table.headers.includes('可观察轮次')?['responses','spread']:['months']
    const target=slots.find(s=>s.rows.flat().some(f=>match.includes(f.key)))??slots[slots.length-1]
    target.tables.push(table)
  }
  return slots
}

function highlight(text:string):ReactNode{
  return text.split(/(\d+(?:\.\d+)?%?)/g).map((v,i)=>i%2?<strong key={i}>{v}</strong>:v)
}
export function FigureRow({group,number}:{group:StudyGraphic[];number:number}){
  return <div className={'rp-plots'+(group.length>1?' rp-plots-pair':'')}>
    {group.map((chart,i)=><figure key={chart.key} className={'rp-plot rp-plot-'+chart.kind}>
      <h4>{chart.title}</h4>
      <StudyPlot chart={chart} wide={group.length===1}/>
      <figcaption><b>Fig. {number+i}</b>{highlight(chart.insight)}<small>{chart.caption}</small></figcaption>
    </figure>)}
  </div>
}

export function MomentStrip({moment}:{moment:StudyMoment}){
  const {turns}=moment
  return <aside className="rp-moment">
    <div>{turns.map((t,i)=><Fragment key={i}>
      {i>0&&<span>＋{t.seconds} 秒</span>}<b className={'rp-speaker-'+t.sender}>{t.sender==='self'?'我':'对方'}</b>
    </Fragment>)}</div>
    <small>本节三条摘录{moment.crossedMidnight?'刚好跨过零点，一共 ': '前后相隔 '}{turns[1].seconds+turns[2].seconds} 秒。仅统计摘录的发送间隔。</small>
  </aside>
}

export function FindingTable({rows,title,number,continued,onOpenChat}:{
  rows:FindingRow[];title:string;number:number;continued:boolean;onOpenChat?:(id:string)=>void
}){
  return <table className="rp-table rp-finding-table">
    <caption><b>Table {number}</b>{title}{continued?'（续）':''}{onOpenChat&&<small>点日期回看原话</small>}</caption>
    <thead><tr><th scope="col">线索</th><th scope="col">从对话中能确认的事</th><th scope="col">提及日期</th></tr></thead>
    <tbody>{rows.map((row,i)=>{
      const days=[...new Set(row.dates)]
      return <tr key={i}>
        <th scope="row">{row.subject}</th>
        <td>{row.finding}</td>
        <td>{days.map(day=>{
          const ids=row.sourceIds?.filter((_,k)=>row.dates[k]===day)??[]
          const label=day.slice(2).replaceAll('-','.')
          return <span key={day}>{onOpenChat&&ids.length?ids.map((id,k)=>
            <button type="button" key={id} className="rp-evidence-link" onClick={()=>onOpenChat(id)}
              aria-label={'查看'+day+'关于'+row.subject+'的第'+(k+1)+'条原话'}>{k?'· '+(k+1):label}</button>
          ):label}</span>
        })}</td>
      </tr>
    })}</tbody>
  </table>
}

export function PhraseTable({metrics}:{metrics:ResearchMetric[]}){
  const counts=new Map<string,Map<string,string>>()
  for(const {phrase,value} of metrics){
    if(!phrase)continue
    const {text,scope,sender}=phrase
    const row=counts.get(text)??new Map<string,string>()
    row.set(scope+'-'+sender,value)
    counts.set(text,row)
  }
  const columns=['all-self','all-other','supported-self','supported-other']
  const rows=[...counts.entries()].filter(([,row])=>columns.every(k=>row.has(k))).slice(0,3)
  if(!rows.length)return null
  return <aside data-private="">
    <table className="rp-table rp-phrase-table">
      <caption>反复出现的短句　·　仅个人版可见</caption>
      <thead>
        <tr><th scope="col" rowSpan={2}>整句原话</th><th scope="colgroup" colSpan={2}>全部话题</th><th scope="colgroup" colSpan={2}>本题主证据</th></tr>
        <tr><th scope="col">我</th><th scope="col">对方</th><th scope="col">我</th><th scope="col">对方</th></tr>
      </thead>
      <tbody>{rows.map(([text,row])=><tr key={text}>
        <th scope="row">「{text}」</th>{columns.map(k=><td key={k}>{row.get(k)}</td>)}
      </tr>)}</tbody>
    </table>
    <p className="rp-phrase-note">左侧统计选定日期内整句相同的全部消息，可能涉及其他话题。右侧只数核对语境后作为本题主要证据的消息，同一轮的重复消息可能已合并。两组数字都只统计消息，不能据此推算事情发生了多少次。</p>
  </aside>
}

export function StudyTable({table,number}:{table:ResearchTable;number:number}){
  return <table className="rp-table rp-study-table">
    <caption><b>Table {number}</b>{table.title}</caption>
    <thead><tr>{table.headers.map((s,i)=><th scope="col" key={i}>{s}</th>)}</tr></thead>
    <tbody>{table.rows.map((row,i)=><tr key={i}>{row.map((value,k)=>k?<td key={k}>{value}</td>:<th scope="row" key={k}>{value}</th>)}</tr>)}</tbody>
  </table>
}
