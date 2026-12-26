import { hasChatText } from '../editorialMessages'
import type { Message } from '../types'
import type { ResearchLead, ResearchSkill, ResearchPoint } from './types'
import { checkSkill, effectiveSkill } from './skills'
import { inputEstimate, type StudyMeter } from './budget'

type DiscoveryCache = {
  getLeads?:(key:string)=>Promise<ResearchLead[]|undefined>
  saveLeads?:(key:string,leads:ResearchLead[])=>Promise<unknown>
}
export type DiscoveryRequest={skill:ResearchSkill;messages:ResearchPoint[]}

export function spread<T>(xs:readonly T[],n:number) {
  return xs.length<=n?[...xs]:Array.from({length:n},(_,k)=>xs[Math.round(k*(xs.length-1)/Math.max(1,n-1))])
}

// Sample complete exchanges around topical words and recurring short turns.
// A separate time-stratified sample keeps the initial vocabulary from acting
// as a gate. All readable messages still go through the full reading stage.
export function discoverySample(rows:readonly Message[],keywords:readonly number[]) {
  const readable:number[]=[],short=new Map<string,number[]>()
  const nearTopic=new Set<number>()
  for(const i of keywords)for(let j=i-5;j<=i+5;j++)nearTopic.add(j)
  rows.forEach((m,i)=>{
    if(!hasChatText(m))return
    readable.push(i)
    const text=m.text.trim()
    if(text.length<2||text.length>12||!/[\p{L}]/u.test(text))return
    const hits=short.get(text)??[]
    hits.push(i);short.set(text,hits)
  })
  const repeated=[...short.values()].filter(xs=>xs.length>=3)
    .map(xs=>({xs,near:xs.filter(i=>nearTopic.has(i))}))
    .sort((a,b)=>b.near.length-a.near.length||b.xs.length-a.xs.length)
    .slice(0,6).map(({xs,near})=>(near.length?near:xs)[0])
  const selected=new Set<number>()
  for(const i of [...spread(keywords,12),...repeated,...spread(readable,keywords.length?6:16)]){
    for(const d of [0,-1,1,2]){
      const at=i+d,m=rows[at]
      if(!m||!hasChatText(m)||Math.abs(Date.parse(m.at+'Z')-Date.parse(rows[i].at+'Z'))>30*60_000)continue
      selected.add(at)
    }
  }
  return [...selected].sort((a,b)=>a-b).slice(0,96).map(i=>{
    const {at,sender,text}=rows[i]
    return {id:String(i+1),at,sender,text:text.trim().slice(0,180).replace(/[\uD800-\uDBFF]$/u,'')}
  })
}

export async function discover(skill:ResearchSkill,rows:readonly Message[],keywords:readonly number[],
  config:unknown,cache:DiscoveryCache,meter:StudyMeter,signal:AbortSignal,windows:number,
  ask:(body:DiscoveryRequest)=>Promise<{leads:ResearchLead[]}>,log:(line:string)=>void) {
  const original={skill:effectiveSkill(skill),leads:[] as ResearchLead[]}
  const messages=discoverySample(rows,keywords)
  if(!messages.length)return original
  const {style:_style,narrative:_narrative,literature:_literature,analyses:_analyses,...criteria}=skill
  const body={skill:criteria,messages}
  const bytes=new TextEncoder().encode(JSON.stringify(['explore-v1',config,body]))
  const hash=await crypto.subtle.digest('SHA-256',bytes)
  const key=Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,'0')).join('')
  try {
    signal.throwIfAborted()
    const saved=await cache.getLeads?.(key)
    if(!saved && (meter.calls+windows+2>meter.budget.maxCalls ||
      meter.tokens+inputEstimate(body)+12_000>meter.budget.maxTokens)){
      log('本次预算优先用于全文阅读和正文，沿用原方案。')
      return original
    }
    if(!saved){
      log('先读 '+messages.length+' 条跨日期样本，寻找具体对象、简短说法和可核对的问题。')
      meter.reserve(body)
    }
    const leads=saved??(await ask(body)).leads
    signal.throwIfAborted()
    if(!Array.isArray(leads)||!leads.length||leads.length>6||leads.some(l=>!Array.isArray(l.terms)))throw Error()
    // Never let a scout change the original goal, focus, exclusions or unit of
    // analysis. The derived questions exist in this run only.
    const keywords=[...new Set([...skill.keywords,...leads.flatMap(l=>l.terms)])].slice(0,32)
    const refined=effectiveSkill(checkSkill({...skill,keywords,questions:leads.map(l=>l.question),
      dimensions:leads.map(({name,rule})=>({name,rule}))}))
    if(!saved)await cache.saveLeads?.(key,leads)
    log((saved?'复用本次选区的探索结果，':'已读样本，')+'按 '+leads.length+' 个具体问题阅读全部聊天。')
    return {skill:refined,leads}
  }catch{
    signal.throwIfAborted()
    log('抽样探索未返回可用问题，保留原任务继续全文阅读。')
    return original
  }
}
