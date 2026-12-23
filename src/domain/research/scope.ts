import type { Message } from '../types'
import type { Extraction, ResearchSkill } from './types'
import { inputEstimate, type StudyMeter } from './budget'

type Source = Pick<Message,'sender'|'at'>
type Entry = Source & Pick<Extraction,'id'|'label'|'subject'|'reason'>
type ScopeInput = {skill:ResearchSkill;events:Entry[]}
export type ScopeResponse = {checked:number;decisions:('keep'|'exclude'|'unclear')[]}
type Cache = {getCheck:(key:string)=>Promise<Extraction[]|undefined>;saveCheck:(key:string,events:Extraction[])=>Promise<unknown>}

async function fingerprint(value:unknown) {
  const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(value)))
  return 'scope-'+Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,'0')).join('')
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
  for(let i=0;i<candidates.length;i+=100) {
    signal.throwIfAborted()
    const batch=candidates.slice(i,i+100)
    const events=batch.map(({id,label,subject,reason},n)=>{
      const m=rows[index.get(id)!]
      if(!m)throw Error('主题复核发现了选区以外的原话。')
      return {id:String(n+1),at:m.at,sender:m.sender,label,subject,reason}
    })
    const {analyses:_analyses,...topic}=skill
    const body={skill:topic,events}
    const key=await fingerprint(['topic-review-v1',config,body,batch.map(e=>e.id)])
    const saved=await cache.getCheck(key)
    if(saved && saved.length===batch.length && saved.every((e,n)=>e.id===batch[n].id&&
      ['support','unclear','counter'].includes(e.stance)&&Boolean(e.outsideTopic)===(e.stance!=='support'))){
      batch.forEach((e,n)=>checked.set(e,saved[n].outsideTopic?{...e,stance:saved[n].stance,outsideTopic:true}:e))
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
  const progress=()=>notify('核对 '+candidates.length+' 条初筛记录，已完成 '+(done+cached)+' / '+count+' 批，复用 '+cached+' 批。')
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
        return verdict==='keep'?e:{...e,stance:verdict==='exclude'?'counter':'unclear',outsideTopic:true}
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
  const unsure=events.filter(e=>e.outsideTopic&&e.stance==='unclear').length
  const note='逐条复核初筛记录的主题，另排除 '+excluded+' 条无关内容，'+unsure+' 条因无法确定所指而未计入。'
  notify(note)
  return {events,note}
}
