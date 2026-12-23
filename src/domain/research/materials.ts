import type { Message } from '../types'
import { hasChatText } from '../editorialMessages'
import type { ResearchEvent, ResearchResult, StoryMaterial } from './types'

// A writing brief has a separate budget from reading. Give contrasts a place
// even in a year of otherwise similar examples. A "counter" is never silently
// reclassified as a positive event.
export function chooseObservations(events:readonly ResearchEvent[],limit=80) {
  const pools=new Map<string,ResearchEvent[]>()
  const quality=(e:ResearchEvent)=>Math.min(6,e.sourceIds.length)*12+Math.min(55,e.reason.length)
  for(const event of events) {
    if(event.stance==='unclear'||event.outsideTopic) continue
    const key=JSON.stringify([event.stance,event.sender,event.label])
    const pool=pools.get(key)
    if(pool) pool.push(event)
    else pools.set(key,[event])
  }
  // Give strong, well documented examples priority, then sample across time.
  const buckets=[...pools.values()]
  for(const bucket of buckets) {
    const best=bucket.reduce((a,b)=>quality(a)>quality(b)?a:b)
    bucket.splice(bucket.indexOf(best),1)
    if(bucket.length>1){
      const ordered=bucket.slice()
      const step=Math.ceil(ordered.length/Math.max(1,Math.floor(limit/buckets.length)))
      let k=0
      for(let i=0;i<step;i++) for(let j=i;j<ordered.length;j+=step) bucket[k++]=ordered[j]
    }
    bucket.unshift(best)
  }
  const support=buckets.filter(b=>b[0].stance==='support')
  const contra=buckets.filter(b=>b[0].stance==='counter')
  const chosen:ResearchEvent[]=[]
  for(let round=0;chosen.length<limit;round++) {
    const n=chosen.length
    for(const bucket of [...support,...contra]){
      if(bucket[round])chosen.push(bucket[round])
      if(chosen.length===limit)break
    }
    if(n===chosen.length)break
  }
  return chosen
}

function clip(text:string) {
  if(text.length<=220) return text
  return text.slice(0,219).replace(/[\uD800-\uDBFF]$/u,'')+'…'
}

export function storyMaterials(rows:readonly Message[],events:readonly ResearchEvent[]):StoryMaterial[] {
  const byId=new Map(rows.map((m,i)=>[m.id,i]))
  const material:StoryMaterial[]=[]
  const used=new Set<string>()
  for(const e of chooseObservations(events)) {
    const anchor=byId.get(e.id)
    if(anchor===undefined || used.has(e.id) || e.subject==='本人自述') continue
    const related=[...new Set([e.id,...e.sourceIds])].map(id=>byId.get(id))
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

export function writingObservations(result:ResearchResult) {
  const available=new Map((result.materials??[]).map(row=>[row.id,row.turns]))
  return chooseObservations(result.events??[]).map(({id,sender,label,subject,reason,stance,at})=>{
    const context=available.get(id)
    available.delete(id)
    return {sender,label,subject,reason,stance,at,...(context?.length?{context}:{})}
  })
}

// Each chapter gets a primary source bundle first. Observations outside those
// bundles provide perspective, without silently counting a lookup as an event.
export function writingBrief(result:ResearchResult) {
  const chapters=result.investigation?.chapters??[]
  const items=writingObservations(result)
  const principals=new Set<ResearchEvent>()
  const observations:typeof items=[]
  const outline=chapters.map(({title,angle,points,ids,interval})=>{
    const anchor=points.find(p=>p.id===ids[0])??points[0]
    const principal=result.events?.find(e=>!e.outsideTopic&&e.id===anchor.id)
    if(principal)principals.add(principal)
    observations.push({
      sender:anchor.sender,at:anchor.at,label:principal?.label??'补查的对话',
      subject:principal?.subject??title,reason:principal?.reason??'以附带的原话为准，不计入统计。',
      stance:principal?.stance??'unclear',
      context:points.map(({sender,at,text})=>({sender,at,text:clip(text.trim())})),
    })
    return {title,angle,indices:[observations.length],...(interval?{interval}:{})}
  })
  let remaining=12-observations.length
  const selected=chooseObservations(result.events??[])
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
