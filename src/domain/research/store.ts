import type { ResearchReport, ResearchSkill, Extraction, ResearchLead } from './types'
import type { ReviewEvent } from '../archiveAssistant'

type Collections = { reports: ResearchReport; skills: ResearchSkill; checks: Extraction[] }
type Bucket = keyof Collections
let pending: Promise<IDBDatabase> | undefined

function connect() {
  return pending ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('wejourney.research', 1)
    request.onupgradeneeded = () => {
      for (const key of ['reports','skills','checks']) request.result.createObjectStore(key)
    }
    request.onsuccess = () => {
      const db = request.result
      db.onversionchange = () => { db.close(); pending = undefined }
      resolve(db)
    }
    request.onerror = () => { pending = undefined; reject(Error('无法打开本机研究库，请检查浏览器存储权限。')) }
  })
}

async function transaction<T>(name: Bucket, mode: IDBTransactionMode, execute: (store: IDBObjectStore) => IDBRequest<T>) {
  const db = await connect()
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(name, mode)
    const request = execute(tx.objectStore(name))
    tx.oncomplete = () => resolve(request.result)
    tx.onabort = () => reject(Error('研究库读写失败，请检查本机存储空间。'))
  })
}

export const all = <K extends Bucket>(name: K) => transaction<Collections[K][]>(name,'readonly', store => store.getAll())
export const get = <K extends Bucket>(name: K, id: string) => transaction<Collections[K] | undefined>(name,'readonly', store => store.get(id))
export const put = <K extends Bucket>(name: K, id: string, data: Collections[K]) => transaction(name,'readwrite', store => store.put(data,id))
export const remove = (name: Bucket, id: string) => transaction(name,'readwrite', store => store.delete(id))
export const clearReviewCache = () => transaction('checks','readwrite', store => store.clear())

// The same local cache and clear action cover both kinds of conversation review.
export const loadReviewBatch = (key:string) => transaction<ReviewEvent[]|undefined>('checks','readonly',store=>store.get('affinity-v1:'+key))
export const saveReviewBatch = (key:string,events:ReviewEvent[]) => transaction('checks','readwrite',store=>store.put(events,'affinity-v1:'+key))

// Discovery has the same lifetime as the reading cache. Keys carry a distinct
// namespace, so clearing the cache also removes the private research plan.
export const getLeads = (key:string) => transaction<ResearchLead[]|undefined>('checks','readonly',store=>store.get('leads:'+key))
export const saveLeads = (key:string,leads:ResearchLead[]) => transaction('checks','readwrite',store=>store.put(leads,'leads:'+key))
