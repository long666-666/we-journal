import { Fragment, type ReactNode } from 'react'
import type { ResearchReport, ResearchTable, StudyGraphic, StudyMoment } from '../../domain/research/types'
import StudyPlot from './StudyPlot'

const wideKeys=new Set(['months','sequence','calendar'])
const related=[['responses','spread','hours'],['shared','mix','comparison'],['shift','activity'],['hours','activity']]
const topicClues:Record<string,RegExp>={
  responses:/回复|回我|一句|接话|秒|抢先|没回|回了|接住|猜到/,spread:/等到|等你|隔了|用时|过了多久/,
  hours:/夜里|夜晚|早上|起床|凌晨|深夜|睡|几点/,months:/月|赛季|一整年|每年|开学|假期|暑假|寒假/,
  shared:/一起|我俩|我们都|那天|同一天/,mix:/我却|你却|你更|我更|反过来|轮到|各自/,
  sequence:/话题|接着|又说|聊着|聊到|转头|说起|开头|顺手|后来才|下文/,
  shift:/上学期|以前|从前|后来|再也|不再|变了|现在/,activity:/最多|那天|一天/,calendar:/连续|天天|隔天/,
}
// Treat model selections as anchors. Automatic placement groups comparable
// scales and balances the remaining pictures across the available sections.
export function arrangeFigures(report:ResearchReport){
  const layout=report.layout!
  const slots=Array.from({length:Math.max(1,report.sections.length)},()=>({rows:[] as StudyGraphic[][],moments:[] as StudyMoment[],tables:[] as ResearchTable[]}))
  const remaining=new Map(layout.figures.map(f=>[f.key,f]))
  for(const m of layout.moments){
    const i=report.sections.findIndex(s=>s.chapterIndex===m.chapter)
    if(i>=0)slots[i].moments.push(m)
    else if(slots[m.chapter])slots[m.chapter].moments.push(m)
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
    if(half.length)slots[i].rows.push(half)
  }
  report.sections.forEach((s,i)=>assign(i,s.figureKeys?.slice(0,2)??[]))
  const fill=(keys:string[],target:number)=>{
    if(!keys.some(k=>remaining.has(k)))return
    const scores=slots.map((slot,i)=>{
      const s=report.sections[i],body=s?[s.heading,...s.paragraphs].join(''):''
      const relevant=keys.filter(k=>topicClues[k]?.test(body)).length
      const pinned=slot.moments.length&&keys.includes('responses')
      return relevant*2+(pinned?5:0)-slot.rows.length*6-Math.abs(i-target*(slots.length-1))*.9-(s?.figureKeys?.length===0?15:0)
    })
    assign(scores.indexOf(Math.max(...scores)),keys)
  }
  for(const group of related){
    const keys=group.filter(k=>remaining.has(k)).slice(0,2)
    if(keys.length===2)fill(keys,keys.includes('responses')?0:keys.includes('shift')?1:.55)
  }
  for(const key of ['months','sequence','calendar'])fill([key],key==='months'?.25:key==='sequence'?.55:.8)
  while(remaining.size)fill([...remaining.keys()].slice(0,2),.5)
  for(const table of layout.tables){
    const match=table.headers.includes('可观察轮次')?['responses','spread']:['months']
    const target=slots.find(s=>s.rows.flat().some(f=>match.includes(f.key)))
    target?.tables.push(table)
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
  const {turns,guess}=moment
  const who=(i:number)=>turns[i].sender==='self'?'我':'你'
  const labels=[who(0)+'先说了一句',who(1)+(guess?'先猜了个结果':'接了一句'),who(2)+'接着往下说']
  return <aside className="rp-moment">
    <div>{turns.map((t,i)=><Fragment key={i}>
      {i>0&&<span>{t.seconds} 秒</span>}<b className={'rp-speaker-'+t.sender}>{labels[i]}</b>
    </Fragment>)}</div>
    <small>选出的三句话{moment.crossedMidnight?'刚好跨过零点，一共 ': '前后相隔 '}{turns[1].seconds+turns[2].seconds} 秒。间隔按摘录时间计算，中间可能还有补充。</small>
  </aside>
}

export function StudyTable({table,number}:{table:ResearchTable;number:number}){
  return <table className="rp-table rp-study-table">
    <caption><b>Table {number}</b>{table.title}</caption>
    <thead><tr>{table.headers.map((s,i)=><th scope="col" key={i}>{s}</th>)}</tr></thead>
    <tbody>{table.rows.map((row,i)=><tr key={i}>{row.map((value,k)=>k?<td key={k}>{value}</td>:<th scope="row" key={k}>{value}</th>)}</tr>)}</tbody>
  </table>
}
