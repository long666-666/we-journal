import { makeBatches, normalizeBatch, mergeAnalysis, toPayload, type Piece, type Batch } from './memory'
import { editBook, portraitKey, readBook, readCompleted, resetCompleted } from './storage'
import { recordWorkSample, type WorkEstimate } from '../workEstimate'
import { estimatePortrait, portraitContext, portraitParallel, portraitTitles } from './estimate'

type Progress = { key:string;contactId:string;demo:boolean;time:string;status:'running'|'failed'|'done'|'cancelled';done:number;total:number;detail:string;estimate?:WorkEstimate;elapsedMs?:number }
const controllers=new Map<string,AbortController>()
const storageKey='wejourney.portraits.progress.v1'
const listeners=new Set<()=>void>()
let logs:Progress[]=[]
if(typeof window!=='undefined') try {
  const list=JSON.parse(localStorage.getItem(storageKey)||'[]')
  if(Array.isArray(list)) logs=list.filter(item=>item&&typeof item.key==='string').map(item=>
    item.status==='running'?{...item,status:'failed',detail:'页面已关闭。继续增量分析可跳过已完成的批次。'}:item)
} catch { /* browser storage is optional for the log */ }
export const watchPortraitJobs=(fn:()=>void)=>{listeners.add(fn);return ()=>{listeners.delete(fn)}}
export const portraitJobs=()=>logs
export const stopPortrait=(key:string)=>controllers.get(key)?.abort()
function update(job:Progress) {
  logs=[job,...logs.filter(item=>item.key!==job.key)].slice(0,30)
  try {localStorage.setItem(storageKey,JSON.stringify(logs))} catch { /* Keep live progress even without local storage. */ }
  for(const fn of listeners) fn()
}

async function extract(batch:Batch,context:string,signal:AbortSignal) {
  const started = Date.now()
  const response=await fetch('/api/portraits/extract',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({messages:toPayload(batch),context}),signal:AbortSignal.any([signal,AbortSignal.timeout(100000)])})
  const data=await response.json().catch(()=>null)
  if(!response.ok||!data) throw Error(response.status===404?'本地服务还未加载人物画像接口，请重启服务。':data?.error||'画像整理失败。')
  const records=normalizeBatch(batch,data.memories)
  recordWorkSample('portrait',Date.now()-started)
  return records
}

export async function analyzePortrait(contactId:string,demo:boolean,rows:Piece[],full:boolean) {
  const key=portraitKey(contactId,demo)
  if(controllers.has(key)) throw Error('这位好友的画像正在整理中。')
  const controller=new AbortController()
  controllers.set(key,controller)
  const {signal}=controller
  const started=Date.now()
  let progress:Progress={key,demo,contactId,time:new Date(started).toISOString(),done:0,total:0,status:'running',detail:'正在核对已分析的记录…'}
  const report=(patch:Partial<Progress>)=>{progress={...progress,...patch,elapsedMs:Math.max(0,Date.now()-started)};update(progress)}
  async function run() {
    const batches=makeBatches(rows,full?undefined:await readCompleted(key))
    if(!batches.length) {report({status:'done',detail:'没有待分析的新消息。'});return}
    const existing=await readBook(key)
    signal.throwIfAborted()
    const estimate=estimatePortrait(batches,existing)
    if(full) await resetCompleted(key)
    report({total:batches.length,estimate,detail:'提取人物事实、交往经历和共同记忆。'})
    let cursor=0,found=0,failed=0,firstError=''
    // Reuse only earlier model-generated titles, never unrelated friends or personal notes.
    let history=portraitTitles(existing)
    async function worker() {
      while(cursor<batches.length) {
        signal.throwIfAborted()
        const batch=batches[cursor++]
        const context=portraitContext(history,batch)
        let incoming
        try {incoming=await extract(batch,context,signal)}
        catch(e) {
          signal.throwIfAborted()
          failed++
          firstError ||= e instanceof Error&&e.name==='TimeoutError'?'文本模型响应超时。':e instanceof Error&&!(e instanceof TypeError)?e.message:'连接画像服务失败。'
          // Do not keep billing more batches when a provider or credential fails.
          cursor=batches.length
          return
        }
        signal.throwIfAborted()
        let updated
        try {updated=await editBook(key,book=>mergeAnalysis(book,incoming),batch.targets.map(row=>row.key))}
        catch(e){cursor=batches.length;throw e}
        history=portraitTitles(updated)
        found+=incoming.length
        report({done:progress.done+1,detail:'已核对 '+(progress.done+1)+' / '+batches.length+' 批，提取 '+found+' 条线索。'})
      }
    }
    const workers=await Promise.allSettled(Array.from({length:Math.min(portraitParallel,batches.length)},worker))
    signal.throwIfAborted()
    const error=workers.find(w=>w.status==='rejected')
    if(error?.status==='rejected') throw error.reason
    if(failed) throw Error(firstError)
    report({status:'done',detail:'已整理 '+batches.length+' 批，提取 '+found+' 条线索。相同记录已合并，手动修改已保留。'})
  }
  try {
    update(progress)
    if(navigator.locks) await navigator.locks.request('wejourney.portrait.'+key,{ifAvailable:true},lock=>{
      if(!lock) throw Error('另一个页面正在分析这位好友。')
      return run()
    })
    else await run()
  } catch(e) {
    const detail=signal.aborted?'已停止。':e instanceof Error?e.message:'分析失败。'
    report({status:signal.aborted?'cancelled':'failed',detail:detail+' 已完成的批次已保存，可继续增量分析。'})
    if(!signal.aborted) throw Error(progress.detail)
  } finally {controllers.delete(key)}
}
