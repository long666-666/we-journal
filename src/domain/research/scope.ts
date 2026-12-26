import type { Message } from '../types'
import { hasChatText } from '../editorialMessages'
import type { Extraction, ResearchSkill } from './types'
import { inputEstimate, type StudyMeter } from './budget'

type Source = Pick<Message,'sender'|'at'>
type Turn = Source & {text:string}
type Entry = Source & Pick<Extraction,'id'|'label'|'subject'|'reason'> & {line:number;context:number[]}
type ScopeInput = {skill:ResearchSkill;events:Entry[];messages:Turn[]}
export type ScopeResponse = {checked:number;decisions:('keep'|'exclude'|'unclear')[]}
type Cache = {getCheck:(key:string)=>Promise<Extraction[]|undefined>;saveCheck:(key:string,events:Extraction[])=>Promise<unknown>}

async function fingerprint(value:unknown) {
  const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(value)))
  return 'scope-'+Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,'0')).join('')
}

// Only send nearby readable turns from the already selected conversation.
// A short question often needs the next speaker's words to resolve its subject.
function passage(rows:Message[],index:Map<string,number>,event:Extraction) {
  const pos=index.get(event.id)
  if(pos===undefined||!hasChatText(rows[pos]))throw Error('主题复核发现了选区以外或不可读的原话。')
  const anchor=rows[pos],time=Date.parse(anchor.at+'Z')
  const context=new Set<number>()
  const near=(i:number)=>!!rows[i] && rows[i].contactId===anchor.contactId && i!==pos &&
    Math.abs(Date.parse(rows[i].at+'Z')-time)<=30*60000 && hasChatText(rows[i])
  const radius=anchor.text.trim().length<=12?3:2
  for(const step of [-1,1]){
    let taken=0
    for(let d=1;d<=6&&taken<radius;d++){
      const i=pos+step*d
      if(near(i)){context.add(i);taken++}
    }
  }
  // The first reader may have linked a relevant reply a little further away.
  for(const id of event.sourceIds) {
    const i=index.get(id)
    if(i!==undefined && near(i))context.add(i)
    if(context.size>=8)break
  }
  return {pos,context:[...context].sort((a,b)=>a-b)}
}

// A row shared by neighbouring observations is sent once. Local line numbers
// live for a single batch and cannot be used to recover archive identifiers.
function scopeBlock(rows:Message[],index:Map<string,number>,candidates:Extraction[],start:number) {
  const passages:ReturnType<typeof passage>[]=[]
  const lines=new Map<number,Turn>()
  let cost=0
  for(let n=start;n<candidates.length&&passages.length<100;n++){
    const e=candidates[n],p=passage(rows,index,e)
    const additions=[p.pos,...p.context].filter(i=>!lines.has(i)).map(i=>{
      const {sender,at,text}=rows[i]
      const t=text.trim()
      return [i,{sender,at,text:t.length>220?t.slice(0,219).replace(/[\uD800-\uDBFF]$/u,'')+'…':t}] as const
    })
    // Keep the review window comparable to a reading batch, even for long turns.
    const extra=62+1.35*(e.label.length+e.subject.length+e.reason.length)+
      additions.reduce((sum,[,m])=>sum+32+1.35*m.text.length,0)
    if(passages.length&&(cost+extra>11200||lines.size+additions.length>220))break
    for(const [i,turn] of additions)lines.set(i,turn)
    passages.push(p)
    cost+=extra
  }
  const ordered=[...lines.keys()].sort((a,b)=>a-b)
  const number=new Map(ordered.map((i,n)=>[i,n+1]))
  const messages=ordered.map(i=>lines.get(i)!)
  const batch=candidates.slice(start,start+passages.length)
  const events=batch.map(({label,subject,reason},n)=>{
    const {pos,context}=passages[n]
    const {at,sender}=rows[pos]
    return {id:String(n+1),at,sender,label,subject,reason,line:number.get(pos)!,context:context.map(i=>number.get(i)!)}
  })
  return {batch,events,messages}
}

function decision(event:Extraction,stance:Extraction['stance']):Extraction {
  if(stance==='support')return event
  // Unclear observations must remain available to follow-up searches. They
  // are excluded from positive counts by stance; only definite mismatches
  // should block access to the original turn.
  return {...event,stance,outsideTopic:stance==='counter'}
}

// Check all positives in order. A recurring name doesn't establish that two
// stories concern the same game, trip, work or person. Never publish a mixture
// of screened and unscreened counts when a review batch is missing.
export async function reviewScope(skill:ResearchSkill,rows:Message[],raw:Extraction[],config:unknown,cache:Cache,
  meter:StudyMeter,signal:AbortSignal,ask:(body:ScopeInput)=>Promise<ScopeResponse>,notify:(s:string)=>void) {
  const index=new Map(rows.map((m,i)=>[m.id,i]))
  const candidates=raw.filter(e=>e.stance==='support').sort((a,b)=>index.get(a.id)!-index.get(b.id)!)
  const checked=new Map<Extraction,Extraction>()
  const blocks:{body:ScopeInput;batch:Extraction[];key:string}[]=[]
  let cached=0,cost=0
  for(let i=0;i<candidates.length;) {
    signal.throwIfAborted()
    const {batch,events,messages}=scopeBlock(rows,index,candidates,i)
    i+=batch.length
    const {analyses:_analyses,...topic}=skill
    const body={skill:topic,events,messages}
    const key=await fingerprint(['topic-review-v2',config,body,batch.map(e=>e.id)])
    const saved=await cache.getCheck(key)
    if(saved && saved.length===batch.length && saved.every((e,n)=>e.id===batch[n].id&&
      ['support','unclear','counter'].includes(e.stance)&&Boolean(e.outsideTopic)===(e.stance==='counter'))){
      batch.forEach((e,n)=>checked.set(e,decision(e,saved[n].stance)))
      cached++
    }else {
      blocks.push({body,batch,key})
      cost+=inputEstimate(body)
    }
  }
  if(!candidates.length)return {events:raw,note:''}
  if(meter.calls+blocks.length+1>meter.budget.maxCalls||meter.tokens+cost>meter.budget.maxTokens) {
    throw Error('预算不足以核对全部主题。已保留初读结果，可调高研究预算后继续，或在研究设置中关闭主题核对。')
  }
  let next=0,done=0
  const count=blocks.length+cached
  const progress=()=>notify('对照原话与前后文核对 '+candidates.length+' 条初筛记录，已完成 '+(done+cached)+' / '+count+' 批，复用 '+cached+' 批。')
  progress()
  const worker=async()=>{
    while(next<blocks.length){
      signal.throwIfAborted()
      const {body,batch,key}=blocks[next++]
      meter.reserve(body)
      const answer=await ask(body)
      signal.throwIfAborted()
      if(answer.checked!==batch.length||answer.decisions?.length!==batch.length||
        answer.decisions.some(d=>!['keep','exclude','unclear'].includes(d)))throw Error('主题复核结果不完整，已保留成功的批次，请重试。')
      const accepted=batch.map((e,i):Extraction=>{
        const verdict=answer.decisions[i]
        return decision(e,verdict==='keep'?'support':verdict==='exclude'?'counter':'unclear')
      })
      await cache.saveCheck(key,accepted)
      batch.forEach((e,i)=>checked.set(e,accepted[i]))
      done++;progress()
    }
  }
  await Promise.all(Array.from({length:Math.min(blocks.length,meter.budget.concurrency)},worker))
  signal.throwIfAborted()
  if(checked.size!==candidates.length)throw Error('未核对全部候选记录。')
  const events=raw.map(e=>checked.get(e)??e)
  const excluded=events.filter(e=>e.outsideTopic&&e.stance==='counter').length
  const unsure=events.filter(e=>e.stance==='unclear').length
  const note='结合原话与前后文复核主题，排除 '+excluded+' 条无关内容，另有 '+unsure+' 条线索待确认，未计入统计。'
  notify(note)
  return {events,note}
}
