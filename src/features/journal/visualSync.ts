import { useEffect, useMemo, useRef, useState } from 'react'
import { isVisualJobActive, listStoryVisualJobs, readVisualChapter, subscribeStoryVisualJobs, type StoryVisualJob } from '../../domain/storyVisualJobs'
import { journalKey, readJournalDraft, type JournalDraft, type JournalSection, type StoryVisual } from './draft'
import { assetKey } from './pageArt'
import { readStoryVisual, saveStoryVisual } from './storyVisualStorage'
import { rebuildStoryVisual } from './storyVisualWorkflow'

type Ready = {
  jobId:string; sectionId:string; sourceSectionId:string; contactId:string; title:string
  assetId:string; aliases?:string[]
}
type Receipt = Ready & {
  visual:StoryVisual; before?:number; updatedAt?:number
  warning?:string; protectedLayer?:JournalSection
}
type Reader = {
  draft:JournalDraft
  paused:boolean
  receive:(receipt:Receipt)=>void
}
const mayAttach = (section:JournalSection, jobId:string) => !section.textOnly && !section.visual &&
  (!section.visualStored && !section.visualJobId || section.visualJobId === jobId)

// A legacy client gave a fresh UUID to every chapter when applying the same
// text job again. Prefer exact IDs and confirmed links, even after a title edit.
// Only infer a legacy match from a whole, unique, ordered batch, never one name.
export function resolveVisualJobs(rows:StoryVisualJob[],book:JournalDraft):StoryVisualJob[] {
  const ids=new Set(book.sections.map(s=>s.id))
  const names=new Map<string,number>()
  book.sections.forEach((s,i)=>{
    const title=s.title.trim()
    names.set(title,names.has(title)?-1:i)
  })
  const exact=new Set(rows.flatMap(j=>j.sections.filter(s=>s.status==='completed'&&ids.has(s.id)).map(s=>s.id)))
  const candidates=new Map<string,number>()
  const matches=rows.map(job=>{
    if(job.status!=='completed'||job.sections.length<3||job.sections.length!==job.total||
        !job.sections.every(s=>s.status==='completed'&&s.hasImage!==false)||
        (job.bookTitle!==book.title.trim().slice(0,150) && !job.sections.every(s=>s.aliases?.length)))return
    const positions=job.sections.map(s=>names.get(s.title.trim())??-1)
    if(positions.some((p,i)=>p<0 || (i>0&&p<=positions[i-1])))return
    const targets=positions.map(p=>book.sections[p].id)
    for(const id of targets)candidates.set(id,(candidates.get(id)??0)+1)
    return targets
  })
  return rows.map((job,i)=>({...job,sections:job.sections.map((s,k)=>{
    if(ids.has(s.id)||s.status!=='completed')return s
    const linked=s.aliases?.find(id=>ids.has(id))
    const inferred=matches[i]?.[k]
    const target=linked??(inferred&&candidates.get(inferred)===1?inferred:undefined)
    return target&&!exact.has(target)?{...s,id:target,sourceSectionId:s.sourceSectionId??s.id}:s
  })}))
}

export function pendingIllustrations(jobs:StoryVisualJob[], book:JournalDraft, recoverMissing=true):Ready[] {
  const waiting = new Map(book.sections.filter(s => !s.textOnly && !s.visual && (recoverMissing || !s.visualStored)).map(s=>[s.id,s]))
  const ready:Ready[]=[]
  for(const job of jobs) for(const chapter of job.sections) {
    const section=waiting.get(chapter.id)
    if(chapter.status!=='completed' || !section || !mayAttach(section,job.id)) continue
    const sourceSectionId=chapter.sourceSectionId??chapter.id
    const assetId=section.visualStored ? assetKey(section) : 'queue/'+job.id+'/'+sourceSectionId
    ready.push({jobId:job.id,sectionId:section.id,sourceSectionId,assetId,aliases:chapter.aliases,
      title:chapter.title,contactId:job.contactId})
    waiting.delete(chapter.id)
  }
  return ready
}

export function withArrivedArt(book:JournalDraft, receipt:Receipt):JournalDraft {
  const {jobId,sectionId,assetId,visual}=receipt
  const target=book.sections.find(s=>s.id===sectionId)
  if(!target||!mayAttach(target,jobId))return book
  const saved=receipt.protectedLayer
  const layer=saved ? {
    visual:saved.visual,assetId:saved.assetId,visualStored:saved.visualStored,visualJobId:saved.visualJobId,
    textOnly:saved.textOnly,artLayout:saved.artLayout,artCrop:saved.artCrop,history:saved.history,
  } : {visual,assetId,visualStored:true,visualJobId:jobId}
  return {...book,sections:book.sections.map(s=>s.id===sectionId?{...s,...layer}:s)}
}

// A match in the open book is enough to load a drawing. A second, older
// copy of the draft in localStorage must never prevent display.
async function loadIllustration(item:Ready,signal:AbortSignal):Promise<Receipt> {
  const key=journalKey(item.contactId)
  const cached=await readStoryVisual(key,item.assetId).catch(()=>undefined)
  signal.throwIfAborted()
  if(cached)return {...item,visual:cached}
  const asset=await readVisualChapter(item.jobId,item.sourceSectionId,signal)
  const visual=await rebuildStoryVisual(asset,signal)
  signal.throwIfAborted()
  let warning:string|undefined
  try {await saveStoryVisual(key,item.assetId,visual)}
  catch {warning='插画已载入，浏览器未能缓存图片。下次打开时会从本机配图任务重新读取。'}
  return {...item,visual,warning}
}

function savedSection(book:JournalDraft,item:Ready) {
  const direct=book.sections.find(s=>s.id===item.sectionId)
  if(direct)return direct
  // Only verified aliases (or the original ID) are safe to write through.
  // A title alone never authorizes replacing anything in a different draft.
  const alternatives=book.sections.filter(s=>s.id===item.sourceSectionId||item.aliases?.includes(s.id))
  return alternatives.length===1 ? alternatives[0] : undefined
}

// Keep this merge synchronous with delivery to the reader. No slower sibling
// or pause during decoding can swallow a successfully saved receipt.
function linkIllustration(receipt:Receipt):Receipt {
  const {contactId,jobId,assetId}=receipt
  const latest=readJournalDraft(contactId)
  const target=latest&&savedSection(latest,receipt)
  if(!latest||!target)return {...receipt,warning:latest?
    '插画已载入当前书稿。保存的版本还没有对应章节，可在编辑中保存当前书稿。':
    '插画已载入当前书稿。未能读取浏览器保存的书稿，原有数据未被覆盖。'}
  const result={...receipt,before:latest.updatedAt,updatedAt:latest.updatedAt}
  if(!mayAttach(target,jobId)){
    // A manual replacement, explicit removal or different task always wins.
    return {...result,protectedLayer:target}
  }
  if(target.visualStored&&assetKey(target)===assetId)return result
  const updatedAt=Math.max(Date.now(),(latest.updatedAt??0)+1)
  const next={...latest,updatedAt,sections:latest.sections.map(s=>s!==target?s:
    {...s,assetId,visualStored:true,visualJobId:jobId})}
  try {
    localStorage.setItem(journalKey(contactId),JSON.stringify(next))
    return {...result,updatedAt}
  } catch {
    return {...result,warning:'插画已载入，浏览器没有保存章节关联。请检查存储空间后保存书稿。'}
  }
}

// One invalidation stream per view. Coalesce bursts, refresh on focus and keep
// low-frequency polling for older servers, sleeping tabs and reconnects.
export function observeVisualJobs(contactId:string|undefined, receive:(jobs:StoryVisualJob[])=>void,
  connection?:(online:boolean)=>void) {
  const controller=new AbortController()
  let timer:ReturnType<typeof setTimeout>|undefined, reading=false, dirty=false
  async function refresh() {
    if(controller.signal.aborted)return
    if(reading){dirty=true;return}
    reading=true
    clearTimeout(timer)
    let delay=contactId?10_000:20_000
    try {
      const {jobs}=await listStoryVisualJobs(contactId,AbortSignal.any([controller.signal,AbortSignal.timeout(15_000)]))
      if(controller.signal.aborted)return
      if(!Array.isArray(jobs))throw Error('任务列表无效。')
      if(jobs.some(isVisualJobActive))delay=3200
      if(!dirty)receive(jobs)
      connection?.(true)
    } catch {
      if(!controller.signal.aborted)connection?.(false)
      delay=4000
    } finally {
      reading=false
      if(!controller.signal.aborted)timer=setTimeout(refresh,dirty?50:delay)
      dirty=false
    }
  }
  const wake=()=>{void refresh()}
  const unsubscribe=subscribeStoryVisualJobs(contactId,wake)
  window.addEventListener('focus',wake)
  window.addEventListener('online',wake)
  document.addEventListener('visibilitychange',wake)
  wake()
  return ()=>{
    controller.abort()
    unsubscribe()
    clearTimeout(timer)
    window.removeEventListener('focus',wake)
    window.removeEventListener('online',wake)
    document.removeEventListener('visibilitychange',wake)
  }
}

export function useLiveArt(contactId:string, active:boolean, reader:Reader) {
  const [snapshots,setJobs]=useState<StoryVisualJob[]>([])
  const jobs=useMemo(()=>resolveVisualJobs(snapshots,reader.draft),[snapshots,reader.draft])
  const [loaded,setLoaded]=useState(false)
  const [offline,setOffline]=useState(false)
  const [attachmentError,setAttachmentError]=useState('')
  const [retry,setRetry]=useState(0)
  const current=useRef(reader)
  const signalWork=useRef<()=>void>(()=>{})
  const latestJobs=useRef(jobs)
  useEffect(()=>{current.current=reader;latestJobs.current=jobs;signalWork.current()},[reader.draft,reader.paused,jobs,reader.receive])
  useEffect(()=>{
    if(!active)return
    return observeVisualJobs(contactId,rows=>{
      setJobs(old=>JSON.stringify(old)===JSON.stringify(rows)?old:rows)
      setLoaded(true)
    },online=>setOffline(!online))
  },[active,contactId,retry])

  useEffect(()=>{
    if(!active)return
    const controller=new AbortController()
    const failures=new Map<string,{tries:number;after:number;message:string}>()
    let timer:ReturnType<typeof setTimeout>|undefined
    let running=false
    async function flush() {
      if(running||controller.signal.aborted||current.current.paused)return
      clearTimeout(timer)
      const pending=pendingIllustrations(latestJobs.current,current.current.draft)
      const keys=new Set(pending.map(item=>item.jobId+'/'+item.sectionId))
      for(const id of failures.keys())if(!keys.has(id))failures.delete(id)
      const work=pending.filter(item=>(failures.get(item.jobId+'/'+item.sectionId)?.after??0)<=Date.now()).slice(0,2)
      if(!work.length) {
        const next=Math.min(...Array.from(failures.values(),f=>f.after))
        if(Number.isFinite(next))timer=setTimeout(flush,Math.max(100,next-Date.now()))
        if(!pending.length)setAttachmentError('')
        return
      }
      running=true
      await Promise.all(work.map(async item=>{
        const key=item.jobId+'/'+item.sectionId
        try {
          const receipt=await loadIllustration(item,AbortSignal.any([controller.signal,AbortSignal.timeout(45_000)]))
          if(controller.signal.aborted||current.current.paused)return
          const target=current.current.draft.sections.find(s=>s.id===item.sectionId)
          if(!target||!mayAttach(target,item.jobId))return
          const result=linkIllustration(receipt)
          const saved=result.protectedLayer
          if(saved?.visualStored&&!saved.visual&&!saved.textOnly) {
            const visual=await readStoryVisual(journalKey(item.contactId),assetKey(saved))
            if(controller.signal.aborted||current.current.paused)return
            if(!visual)throw Error('已保留书稿中原有的插画版本，但未找到它的本机缓存。')
            result.protectedLayer={...saved,visual}
          }
          current.current.receive(result)
          failures.delete(key)
        } catch(error) {
          if(controller.signal.aborted)return
          const tries=(failures.get(key)?.tries??0)+1
          const message='《'+item.title+'》已出图，载入失败。'+(error instanceof Error?error.message:'')
          failures.set(key,{tries,after:tries>=4?Infinity:Date.now()+1500*2**(tries-1),message})
        }
      }))
      running=false
      if(controller.signal.aborted)return
      const failed=Array.from(failures.values())
      setAttachmentError(failed.length?failed[0].message+(failed.some(f=>Number.isFinite(f.after))?' 正在自动重连。':' 可重新载入，无需重新生图。'):'')
      // Let React commit the arrivals before selecting the next pair.
      timer=setTimeout(flush,80)
    }
    signalWork.current=()=>{void flush()}
    setAttachmentError('')
    void flush()
    return ()=>{signalWork.current=()=>{};controller.abort();clearTimeout(timer)}
  },[active,contactId,retry])
  return {jobs,loaded,offline,attachmentError,reload:()=>setRetry(n=>n+1),
    remember:(task:StoryVisualJob)=>setJobs(list=>[task,...list.filter(t=>t.id!==task.id)])}
}

// Keep other books current when the reader has been closed. The open reader
// owns its own merge so it can preserve any unsaved edits.
export function useBackgroundArt(enabled:boolean,openContact?:string) {
  useEffect(()=>{
    if(!enabled)return
    const controller=new AbortController()
    let jobs:StoryVisualJob[]=[]
    let busy=false,again=false
    async function drain(){
      if(busy){again=true;return}
      busy=true
      do {
        again=false
        const ids=new Set(jobs.filter(job=>job.contactId!==openContact&&job.completed).map(job=>job.contactId))
        for(const id of ids) {
          if(controller.signal.aborted)return
          const book=readJournalDraft(id)
          if(!book)continue
          const items=pendingIllustrations(resolveVisualJobs(jobs.filter(job=>job.contactId===id),book),book,false)
          for(const item of items) {
            if(controller.signal.aborted)return
            try {
              const receipt=await loadIllustration(item,AbortSignal.any([controller.signal,AbortSignal.timeout(45_000)]))
              if(controller.signal.aborted)return
              linkIllustration(receipt)
            }
            catch { /* The next snapshot and the reader can recover an unavailable local asset. */ }
          }
        }
      } while(again&&!controller.signal.aborted)
      busy=false
    }
    const stop=observeVisualJobs(undefined,rows=>{jobs=rows;void drain()})
    return ()=>{stop();controller.abort()}
  },[enabled,openContact])
}
