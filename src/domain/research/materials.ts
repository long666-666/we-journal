import type { Message } from '../types'
import { hasChatText } from '../editorialMessages'
import type { ResearchEvent, ResearchResult, ResearchSkill, StoryMaterial } from './types'

const normalize=(text:string)=>text.normalize('NFKC').toLowerCase().replace(/[\s\p{P}]+/gu,'')
function queryTerms(text:string) {
  const words=text.normalize('NFKC').toLowerCase()
    .replace(/我们|双方|对方|聊天|记录|哪些|什么时候|什么|如何|多少|有没有|是不是/gu,' ')
    .match(/[\p{Script=Han}]{2,}|[a-z0-9]{2,}/gu)??[]
  return [...new Set(words.flatMap(word=>/^[a-z0-9]/u.test(word)?[word]:
    Array.from({length:word.length-1},(_,i)=>word.slice(i,i+2))))]
}

// Select for question coverage and independent evidence. Neither a long model
// explanation nor a large bundle of linked turns makes an event more relevant.
// This ranks material for reading only; it never changes any fact or count.
export function chooseObservations(events:readonly ResearchEvent[],limit=80,skill?:ResearchSkill) {
  const questions=[skill?.goal??'',...(skill?.questions??[])].map(queryTerms)
  const keywords=(skill?.keywords??[]).map(normalize).filter(k=>k.length>=2)
  const candidates=events.filter(e=>e.stance!=='unclear'&&!e.outsideTopic).map(e=>{
    const subject=normalize(e.subject)
    const text=[subject,normalize(e.reason),normalize(e.label)].join(' ')
    const hits=questions.flatMap((terms,i)=>terms.some(t=>text.includes(t))?[i]:[])
    const relevance=Number(hits.length>0)+Number(hits.includes(0))+
      Number(keywords.some(t=>text.includes(t)))+Number(questions.some(terms=>terms.some(t=>subject.includes(t))))
    return {e,hits,relevance,subject,day:e.at.slice(0,10),month:e.at.slice(0,7),
      group:JSON.stringify([e.stance,e.sender,e.label])}
  })
  const covered=new Set<number>(),sources=new Set<string>(),days=new Set<string>(),months=new Set<string>()
  const groups=new Map<string,number>(),subjects=new Map<string,number>()
  const chosen:ResearchEvent[]=[]
  while(chosen.length<limit&&candidates.length) {
    let best=0,highest=-Infinity
    for(let i=0;i<candidates.length;i++){
      const {e,hits,relevance,subject,group,day,month}=candidates[i]
      const prior=groups.get(group)??0
      // Keep room for counterexamples, both speakers and different periods.
      // A second mention on a different day can be worth revisiting.
      const score=relevance+(hits.some(q=>!covered.has(q))?4:0)+
        (prior===0?6:0)-Math.log2(1+prior)*2-Math.max(0,(subjects.get(subject)??0)-1)-
        (sources.has(e.id)?12:0)-(days.has(day)?3:0)-(months.has(month)?1:0)-
        (!chosen.length&&e.stance==='counter'?10:0)
      if(score>highest){highest=score;best=i}
    }
    const {e,hits,subject,group,day,month}=candidates.splice(best,1)[0]
    chosen.push(e)
    for(const q of hits)covered.add(q)
    groups.set(group,(groups.get(group)??0)+1)
    subjects.set(subject,(subjects.get(subject)??0)+1)
    sources.add(e.id);days.add(day);months.add(month)
  }
  return chosen
}

function clip(text:string) {
  if(text.length<=220) return text
  return text.slice(0,219).replace(/[\uD800-\uDBFF]$/u,'')+'…'
}

export function storyMaterials(rows:readonly Message[],events:readonly ResearchEvent[],skill?:ResearchSkill):StoryMaterial[] {
  const byId=new Map(rows.map((m,i)=>[m.id,i]))
  const material:StoryMaterial[]=[]
  const used=new Set<string>()
  const excluded=new Set(events.filter(e=>e.outsideTopic).map(e=>e.id))
  for(const e of events)if(!e.outsideTopic)excluded.delete(e.id)
  const selected=chooseObservations(events,80,skill)
  for(const e of selected) {
    const anchor=byId.get(e.id)
    if(anchor===undefined || used.has(e.id) || e.subject==='本人自述') continue
    const linked=selected.filter(other=>other.id===e.id).flatMap(other=>other.sourceIds)
    const related=[...new Set([e.id,...linked])].filter(id=>!excluded.has(id)).map(id=>byId.get(id))
      .filter((i):i is number=>i!==undefined && hasChatText(rows[i]))
      .sort((a,b)=>Math.abs(a-anchor)-Math.abs(b-anchor)).slice(0,10).sort((a,b)=>a-b)
    // Never send unrelated nearby messages merely to fill a quote block.
    if(!related.includes(anchor))continue
    const turns=related.map(i=>({sender:rows[i].sender,at:rows[i].at,text:clip(rows[i].text.trim())}))
    material.push({id:e.id,turns})
    used.add(e.id)
    if(material.length===12)break
  }
  return material
}

function observationsFor(result:ResearchResult,selected:ResearchEvent[]) {
  const available=new Map((result.materials??[]).map(row=>[row.id,row.turns]))
  return selected.map(({id,sender,label,subject,reason,stance,at})=>{
    const context=available.get(id)
    available.delete(id)
    return {sender,label,subject,reason,stance,at,...(context?.length?{context}:{})}
  })
}

export function writingObservations(result:ResearchResult,skill?:ResearchSkill) {
  return observationsFor(result,chooseObservations(result.events??[],80,skill))
}

// Each chapter gets a primary source bundle first. Observations outside those
// bundles provide perspective, without silently counting a lookup as an event.
export function writingBrief(result:ResearchResult,skill?:ResearchSkill) {
  const chapters=result.investigation?.chapters??[]
  const selected=chooseObservations(result.events??[],80,skill)
  const items=observationsFor(result,selected)
  const principals=new Set<ResearchEvent>()
  const observations:typeof items=[]
  const outline=chapters.map(({title,angle,points,ids,interval,question,facts})=>{
    const anchor=points.find(p=>p.id===ids[0])??points[0]
    const principal=result.events?.find(e=>!e.outsideTopic&&e.id===anchor.id)
    if(principal)principals.add(principal)
    observations.push({
      sender:anchor.sender,at:anchor.at,label:principal?.label??'补查的对话',
      subject:principal?.subject??title,reason:principal?.reason??'以附带的原话为准，不计入统计。',
      stance:principal?.stance??'unclear',
      context:points.map(({sender,at,text})=>({sender,at,text:clip(text.trim())})),
    })
    return {title,angle,indices:[observations.length],...(interval?{interval}:{}),...(question?{question}:{}),
      ...(facts?.length?{facts:facts.map(({subject,finding})=>({subject,finding}))}:{})}
  })
  let remaining=12-observations.length
  const anchors=new Set(chapters.flatMap(chapter=>chapter.ids))
  const contextByEvent=new Map(selected.map((event,i)=>[event,items[i]]))
  const extra=(result.events??[]).filter(e=>!e.outsideTopic&&anchors.has(e.id))
  for(const event of new Set([...extra,...selected])){
    if(principals.has(event)||observations.length===80)continue
    const {id,sender,at,label,subject,reason,stance}=event
    const context=anchors.has(id)?undefined:contextByEvent.get(event)?.context
    const item={sender,at,label,subject,reason,stance}
    if(context && remaining>0){observations.push({...item,context});remaining--}
    else observations.push(item)
    chapters.forEach((chapter,n)=>{
      if(chapter.ids.includes(id))outline[n].indices.push(observations.length)
    })
  }
  return {observations,outline}
}
