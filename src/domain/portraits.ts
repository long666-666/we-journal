import {useCallback,useEffect,useMemo,useState,useSyncExternalStore} from 'react'
import type { Archive, Message } from './types'
import {emptyBook,forgetMemory,localMemories,makeBatches,materialize,saveMemory,splitRows,type PortraitBook,type PortraitMemory} from './portrait/memory'
import {editBook,portraitKey,readBook,readCompleted,watchBooks} from './portrait/storage'
import {analyzePortrait,portraitJobs,stopPortrait,watchPortraitJobs} from './portrait/jobs'
import {estimatePortrait} from './portrait/estimate'
export {blankMemory,type PortraitMemory,type MemoryKind,type MemoryStatus} from './portrait/memory'

type Snapshot={key:string;book:PortraitBook;done:Set<string>;error?:string}
export function usePortrait(archive:Archive,contactId:string,demo:boolean) {
  const valid=archive.contacts.some(c=>c.id===contactId&&c.kind==='private')
  const key=portraitKey(contactId,demo)
  const [snapshot,setSnapshot]=useState<Snapshot>()
  const progress=useSyncExternalStore(watchPortraitJobs,portraitJobs).find(item=>item.key===key)
  const messages=useMemo(()=>valid?archive.messages.filter(m=>m.contactId===contactId).sort((a,b)=>a.at.localeCompare(b.at)):[],[valid,contactId,archive.messages])
  const pieces=useMemo(()=>splitRows(messages),[messages])
  const local=useMemo(()=>localMemories(messages,demo),[messages,demo])
  const fullPlan=useMemo(()=>makeBatches(pieces),[pieces])
  const active=snapshot?.key===key?snapshot:undefined
  const memories=useMemo(()=>materialize(active?.book??emptyBook(),local),[active?.book,local])
  const remaining=useMemo(()=>active?.done.size?makeBatches(pieces,active.done):fullPlan,[pieces,active?.done,fullPlan])
  const estimateAnalysis=useCallback((full:boolean)=>estimatePortrait(full?fullPlan:remaining,active?.book??emptyBook()),
    [fullPlan,remaining,active?.book])
  const countRows=(rows:{id:string}[])=>new Set(rows.map(row=>row.id)).size
  const newCount=useMemo(()=>countRows(remaining.flatMap(b=>b.targets)),[remaining])
  const totalCount=useMemo(()=>countRows(pieces),[pieces])
  useEffect(()=>{
    if(!valid) return
    let sequence=0
    async function reload() {
      const seq=++sequence
      try {
        const [book,done]=await Promise.all([readBook(key),readCompleted(key)])
        if(seq===sequence) setSnapshot({key,book,done})
      }catch(e) {
        if(seq===sequence) setSnapshot({key,book:emptyBook(),done:new Set(),error:e instanceof Error?e.message:'无法读取画像库。'})
      }
    }
    void reload()
    let timer:ReturnType<typeof setTimeout>|undefined
    const unsubscribe=watchBooks(changed=>{
      if(changed!==key)return
      clearTimeout(timer)
      timer=setTimeout(()=>void reload(),progress?.status==='running'?300:0)
    })
    return ()=>{sequence++;unsubscribe();clearTimeout(timer)}
  },[key,valid,progress?.status])
  function requireContact() {
    if(!valid||!active||active.error) throw Error('请先打开一位私聊好友的人物画像。')
  }
  return {memories,progress,estimatedBatches:remaining.length,fullBatches:fullPlan.length,totalCount,newCount,estimateAnalysis,
    ready:!!active&&!active.error,error:active?.error||'',
    async save(next:PortraitMemory){
      requireContact()
      await editBook(key,book=>saveMemory(book,next,memories.find(m=>m.id===next.id)))
    },
    async remove(id:string){
      requireContact()
      const record=memories.find(m=>m.id===id)
      if(record) await editBook(key,book=>forgetMemory(book,record))
    },
    async analyze(full:boolean){
      requireContact()
      await analyzePortrait(contactId,demo,pieces,full)
    },
    cancel:()=>stopPortrait(key)}
}

// Always read at submission time, including changes made in another tab.
export async function loadPortrait(contactId:string,demo:boolean,messages:Message[]) {
  const local=localMemories(messages.filter(m=>m.contactId===contactId).sort((a,b)=>a.at.localeCompare(b.at)),demo)
  const book=await readBook(portraitKey(contactId,demo))
  return materialize(book,local)
}
