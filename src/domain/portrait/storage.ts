import { emptyBook, type PortraitBook } from './memory'

export const portraitKey=(id:string,demo:boolean)=>JSON.stringify([demo?'demo':'archive',id])
let db:Promise<IDBDatabase>|undefined
function connect() {
  if(db) return db
  db=new Promise<IDBDatabase>((resolve,reject)=>{
    const req=indexedDB.open('wejourney.portraits',1)
    req.onupgradeneeded=()=>{
      req.result.createObjectStore('books')
      req.result.createObjectStore('batches').createIndex('owner','owner')
    }
    req.onerror=()=>{db=undefined;reject(Error('无法打开本机人物画像库。请检查浏览器存储权限。'))}
    req.onsuccess=()=>{
      const database=req.result
      database.onversionchange=()=>{database.close();db=undefined}
      resolve(database)
    }
  })
  return db
}
export async function readBook(key:string):Promise<PortraitBook> {
  const db=await connect()
  return new Promise((resolve,reject)=>{
    const req=db.transaction('books').objectStore('books').get(key)
    req.onsuccess=()=>resolve(req.result??emptyBook())
    req.onerror=()=>reject(Error('未能读取人物画像。'))
  })
}
export async function readCompleted(key:string):Promise<Set<string>> {
  const db=await connect()
  return new Promise((resolve,reject)=>{
    const req=db.transaction('batches').objectStore('batches').index('owner').getAll(key)
    req.onsuccess=()=>{
      const keys=new Set<string>()
      for(const row of req.result) for(const id of row.checked) keys.add(id)
      resolve(keys)
    }
    req.onerror=()=>reject(Error('读取已分析的批次失败。'))
  })
}
// A full re-analysis starts a new set of checkpoints, keeping existing memories.
export async function resetCompleted(key:string) {
  const db=await connect()
  return new Promise<void>((resolve,reject)=>{
    const tx=db.transaction('batches','readwrite')
    const store=tx.objectStore('batches')
    const keys=store.index('owner').getAllKeys(key)
    keys.onsuccess=()=>{for(const id of keys.result)store.delete(id)}
    tx.oncomplete=()=>resolve()
    tx.onabort=()=>reject(Error('无法准备重新分析，请检查浏览器存储权限。'))
  })
}
const listeners=new Set<(key:string)=>void>()
export function watchBooks(listener:(key:string)=>void) {
  listeners.add(listener)
  return ()=>{listeners.delete(listener)}
}
const channel=typeof window!=='undefined'&&typeof BroadcastChannel!=='undefined'?new BroadcastChannel('wejourney.portraits'):null
if(channel)channel.onmessage=e=>{for(const notify of listeners)notify(e.data)}
// Read current records inside the same write transaction as the checkpoint.
// A slow model response must not undo changes made while it was in flight.
export async function editBook(key:string,edit:(book:PortraitBook)=>PortraitBook,checked?:string[]) {
  const db=await connect()
  return new Promise<PortraitBook>((resolve,reject)=>{
    const tx=db.transaction(checked?['books','batches']:['books'],'readwrite')
    const books=tx.objectStore('books'),req=books.get(key)
    let next:PortraitBook
    req.onsuccess=()=>{
      try {
        next=edit(req.result??emptyBook())
        books.put(next,key)
        if(checked?.length) tx.objectStore('batches').put({owner:key,checked},[key,checked[0],checked[checked.length-1]])
      } catch(e) {tx.abort();reject(e)}
    }
    tx.onabort=()=>reject(Error('保存人物画像失败，请检查本机存储空间。已完成的批次仍会保留。'))
    tx.oncomplete=()=>{
      for(const notify of listeners) notify(key)
      channel?.postMessage(key)
      resolve(next)
    }
  })
}
