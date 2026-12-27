import type {Message} from '../types'
import {hasChatText} from '../editorialMessages'
import type {Extraction, ResearchSkill} from './types'

export type ReadingLine = Pick<Message,'sender'|'at'|'text'|'id'>
export type ReadingWindow = { messages:ReadingLine[]; targetIds:string[] }
type Piece = ReadingLine & { origin:string; cost:number }
export type ReadingPlan = {
  pieces:Piece[]; windows:{start:number;end:number}[]; readable:number; characters:number; estimatedTokens:number
}

// Count CJK conservatively, plus an envelope for the timestamp, speaker and
// local number. This is a sizing heuristic, not a provider billing tokenizer.
function tokenEstimate(s:string) {
  const ascii=s.match(/[\x00-\x7f]/g)?.length??0
  return 32 + Math.ceil(ascii/3 + (s.length-ascii)*1.35)
}
const targetBudget=10800, contextBudget=1650
const neighbors=8
function limits(pieces:Piece[],start:number,end:number) {
  let left=start, right=end, before=0, after=0
  while(left>0 && start-left<neighbors && before+pieces[left-1].cost<=contextBudget) before+=pieces[--left].cost
  while(right<pieces.length && right-end<neighbors && after+pieces[right].cost<=contextBudget) after+=pieces[right++].cost
  return {left,right,before,after}
}
export function planReading(messages:readonly Message[],skill:ResearchSkill):ReadingPlan {
  const pieces:Piece[]=[]
  let readable=0,characters=0,estimatedTokens=0
  for (const m of messages) {
    if(!hasChatText(m)) continue
    readable++
    characters+=m.text.length
    for(let offset=0;offset<m.text.length;) {
      let until=Math.min(m.text.length,offset+3400)
      if(until<m.text.length) {
        const cut=m.text.lastIndexOf('。',until-1)
        if(cut-offset>2300) until=cut+1
        if(/[\uD800-\uDBFF]/.test(m.text[until-1])) until--
      }
      const text=m.text.slice(offset,until)
      // Piece identifiers never contain the conversation or archive ID.
      pieces.push({id:String(pieces.length+1),origin:m.id,sender:m.sender,at:m.at,text,cost:tokenEstimate(text)})
      offset=until
    }
  }
  const windows:ReadingPlan['windows']=[]
  const targetLimit=skill.kind==='affinity'?112:280
  for(let start=0;start<pieces.length;) {
    let end=start, cost=0, boundary=0
    while(end<pieces.length && end-start<targetLimit && cost+pieces[end].cost<=targetBudget) {
      if(end>start && (end-start>targetLimit*.72 || cost>targetBudget*.72) &&
        Date.parse(pieces[end].at)-Date.parse(pieces[end-1].at)>=skill.gapMinutes*60000) boundary=end
      cost+=pieces[end++].cost
    }
    if(boundary && end<pieces.length) end=boundary
    const pad=limits(pieces,start,end)
    estimatedTokens+=pad.before+pad.after
    for(let k=start;k<end;k++) estimatedTokens+=pieces[k].cost
    windows.push({start,end})
    start=end
  }
  return {pieces,windows,characters,estimatedTokens,readable}
}

export function materialize(plan:ReadingPlan,start:number,end:number):ReadingWindow {
  const {left,right}=limits(plan.pieces,start,end)
  return {
    messages:plan.pieces.slice(left,right).map(({id,sender,at,text})=>({id,sender,at,text})),
    targetIds:plan.pieces.slice(start,end).map(p=>p.id),
  }
}

type Checked={checked:number;events:Extraction[]}
type Cache={get:(key:string)=>Promise<Extraction[]|undefined>;save:(key:string,events:Extraction[])=>Promise<unknown>}
type Reader=(batch:ReadingWindow)=>Promise<Checked>
class TemporarilyUnavailable extends Error {}

function retryDelay(signal:AbortSignal) {
  signal.throwIfAborted()
  return new Promise<void>((resolve,reject)=>{
    const timer=setTimeout(()=>{
      signal.removeEventListener('abort',cancel)
      resolve()
    },1000)
    function cancel() {
      clearTimeout(timer)
      reject(signal.reason)
    }
    signal.addEventListener('abort',cancel,{once:true})
  })
}

// Only incomplete output or excessive input warrants splitting. An outage
// must never multiply the number of requests through recursive subdivision.
function recovery(status:number|undefined,message:string,code?:string) {
  if(code && ['AUTH_FAILED','RATE_LIMITED','INSUFFICIENT_QUOTA','UPSTREAM_REJECTED','REQUEST_REJECTED','BUDGET_EXHAUSTED','BUDGET_INVALID','BUDGET_STORE_ERROR'].includes(code)) return 'stop'
  if(/密钥|权限|达到上限|余额|限流|请先.*配置|无法读取.*模型设置/.test(message)) return 'stop'
  if(code === 'CONTEXT_TOO_LONG' || code === 'OUTPUT_TRUNCATED' || code === 'OUTPUT_TOO_LARGE' ||
    status===413 || (status===502 && /^(复核覆盖|本批|模型返回的研究内容|模型输出达到|模型响应超出|模型返回的 JSON)/.test(message))) return 'split'
  return [408,500,502,503,504].includes(status??0)?'retry':'stop'
}

async function hash(data:unknown) {
  const bytes=new TextEncoder().encode(JSON.stringify(data))
  const value=await crypto.subtle.digest('SHA-256',bytes)
  return Array.from(new Uint8Array(value),x=>x.toString(16).padStart(2,'0')).join('')
}

export async function readAll(plan:ReadingPlan,skill:ResearchSkill,config:unknown,caller:AbortSignal,
  read:Reader,cache:Cache,progress:(done:number,cached:number,targets:number,split:number)=>void,concurrency=3) {
  const stopped=new AbortController()
  const signal=AbortSignal.any([caller,stopped.signal])
  // Writing tone, narrative and bibliography have no bearing on extraction.
  // Changing a title's voice should not cause another full paid reading.
  const {style: _style,narrative: _narrative,literature: _literature,analyses: _analyses,...criteria}=skill
  const base=await hash([skill.kind==='topic' && skill.intent==='study'?'research-questions-v5':'research-full-v4',criteria,config])
  const parts:Extraction[][]=[]
  const failures:TemporarilyUnavailable[]=[]
  const labels=new Set(skill.dimensions?.map(d=>d.name))
  let next=0,done=0,cached=0,targets=0,split=0
  const source=(id:string)=>plan.pieces[Number(id)-1].origin
  async function readPart(start:number,end:number,depth=0):Promise<Extraction[]> {
    signal.throwIfAborted()
    const batch=materialize(plan,start,end)
    const key=await hash([base,batch])
    const saved=await cache.get(key)
    const primary=new Set(batch.targetIds), ids=new Set(batch.messages.map(m=>m.id))
    const valid=(items:Extraction[])=>Array.isArray(items) && items.every(e=>
      e && primary.has(e.id) && labels.has(e.label) && typeof e.reason==='string' && typeof e.subject==='string' &&
      ['support','counter','unclear'].includes(e.stance) && Array.isArray(e.sourceIds) &&
      e.sourceIds.includes(e.id) && e.sourceIds.every(id=>ids.has(id)))
    let events:Extraction[]
    if(saved && valid(saved)) {
      events=saved
      if(!depth) cached++
    } else {
      for(let attempt=0;;attempt++) {
        signal.throwIfAborted()
        try {
          const result=await read(batch)
          if(result.checked!==batch.targetIds.length || !valid(result.events))
            throw Object.assign(Error('复核覆盖数量或来源不完整。'),{status:502})
          events=result.events
          break
        } catch(error) {
          signal.throwIfAborted()
          const status=(error as {status?:number})?.status
          const message=error instanceof Error?error.message:'深度阅读失败。'
          // An isolated full-window provider deadline can mask an unusually
          // dense passage. Halve it once, never multiply a general outage.
          const slowWindow=status===504 && /本批研究请求超时/.test(message) &&
            !depth && end-start>110 && done>cached
          const action=slowWindow?'split':recovery(status,message,(error as {code?:string})?.code)
          if(action==='retry' && !attempt) {
            await retryDelay(signal)
            continue
          }
          if(action==='split' && depth<3 && end-start>=8) {
            split++
            progress(done,cached,targets,split)
            const mid=start+Math.floor((end-start)/2)
            const left=await readPart(start,mid,depth+1)
            const right=await readPart(mid,end,depth+1)
            // Cache the combined response under the original window as well.
            events=[...left,...right]
            break
          }
          const detail='第 '+(start+1)+'–'+end+' 个文本片段未完成。'+message
          throw action==='retry'?new TemporarilyUnavailable(detail):Error(detail)
        }
      }
      signal.throwIfAborted()
      await cache.save(key,events)
    }
    return events
  }
  async function worker() {
    // Keep good batches when one range repeatedly fails. Stop scheduling
    // new work after two unresolved outages, then drain in-flight requests.
    while(next<plan.windows.length && failures.length<2) {
      signal.throwIfAborted()
      const n=next++
      const {start,end}=plan.windows[n]
      let events:Extraction[]
      try {
        events=await readPart(start,end)
      } catch(error) {
        if(!(error instanceof TemporarilyUnavailable)) throw error
        failures.push(error)
        continue
      }
      signal.throwIfAborted()
      parts[n]=events.map(e=>({...e,id:source(e.id),sourceIds:[...new Set(e.sourceIds.map(source))]}))
      targets+=end-start
      progress(++done,cached,targets,split)
    }
  }
  try {
    await Promise.all(Array.from({length:Math.min(6,Math.max(1,Math.floor(concurrency)||1),plan.windows.length)},worker))
    signal.throwIfAborted()
    if(failures.length) throw Error(failures[0].message+' 已完成 '+done+' / '+plan.windows.length+' 批，重试会复用已完成的批次。')
  } finally {
    stopped.abort()
  }
  if(targets!==plan.pieces.length) throw Error('全文覆盖检查未通过，已停止生成报告。')
  return {events:parts.flat(),cached,split}
}
