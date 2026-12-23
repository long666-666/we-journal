import { isStoryVisual, type JournalDraft, type StoryVisual } from './draft'
import { assetKey, illustrations, storedKeys } from './pageArt'

const databaseName = 'wejourney.story-visuals'
const storeName = 'chapters'
const bookIndex = 'book'

type StoredVisual = { bookKey: string; sectionId: string; visual: StoryVisual }

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) {
      reject(new Error('当前浏览器无法使用本地插画存储。'))
      return
    }
    const request = indexedDB.open(databaseName, 1)
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore(storeName, { keyPath: ['bookKey', 'sectionId'] })
      store.createIndex(bookIndex, 'bookKey')
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(new Error('无法打开本地插画存储。'))
  })
}

async function transact<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>) {
  const database = await openDatabase()
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = database.transaction(storeName, mode)
      const request = action(transaction.objectStore(storeName))
      transaction.oncomplete = () => resolve(request.result)
      transaction.onabort = () => reject(new Error('本地插画操作失败，请检查浏览器存储空间。', { cause: transaction.error }))
    })
  } finally {
    database.close()
  }
}

export async function readStoryVisual(bookKey:string,assetId:string):Promise<StoryVisual|undefined>{
  const row:StoredVisual|undefined=await transact('readonly',store=>store.get([bookKey,assetId]))
  return isStoryVisual(row?.visual)?row.visual:undefined
}

export async function readStoryVisuals(bookKey: string,book?:JournalDraft): Promise<Record<string, StoryVisual>> {
  const visuals: Record<string, StoryVisual> = Object.create(null)
  if (!book) {
    const rows: StoredVisual[] = await transact('readonly', store => store.index(bookIndex).getAll(bookKey))
    for (const row of rows) if (isStoryVisual(row.visual)) visuals[row.sectionId] = row.visual
    return visuals
  }
  // Fetch visible versions together. Leave old versions on disk until the user asks for one.
  const keys = new Set(illustrations(book).filter(layer => layer.visualStored).map(assetKey))
  if (!keys.size) return visuals
  const database = await openDatabase()
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(storeName, 'readonly')
      const store = transaction.objectStore(storeName)
      transaction.oncomplete = () => resolve()
      transaction.onabort = () => reject(new Error('暂时无法读取本机插画。', { cause: transaction.error }))
      for (const id of keys) {
        const request = store.get([bookKey, id])
        request.onsuccess = () => {
          const row: StoredVisual | undefined = request.result
          if (isStoryVisual(row?.visual)) visuals[id] = row.visual
        }
      }
    })
  } finally {
    database.close()
  }
  return visuals
}

export async function saveStoryVisual(bookKey: string, sectionId: string, visual: StoryVisual): Promise<void> {
  await transact('readwrite', store => store.put({ bookKey, sectionId, visual } satisfies StoredVisual))
}

export async function removeStoryVisual(bookKey: string, sectionId: string): Promise<void> {
  await transact('readwrite', store => store.delete([bookKey, sectionId]))
}

export function withoutStoredArtwork(book: JournalDraft, durableIds: ReadonlySet<string>): JournalDraft {
  const strip=<T extends JournalDraft['sections'][number] | NonNullable<JournalDraft['sections'][number]['pageArt']>[number]>(item:T)=>({
    ...item,...(item.visual&&durableIds.has(item.id)?{visual:undefined,visualStored:true}:{}),
    history:item.history?.map(({visual:_visual,...rest})=>rest),
  })
  return {
    ...book,
    sections: book.sections.map(section=>({...strip(section),pageArt:section.pageArt?.map(strip)})),
  }
}

// New edits use immutable asset keys. If the text save fails the previous
// book still refers to its original images.
export async function storeChangedArt(bookKey:string,before:JournalDraft,after:JournalDraft){
  const prior=storedKeys(before)
  const writes=new Map<string,StoryVisual>()
  for(const layer of illustrations(after)){
    if(layer.visualStored&&layer.visual&&!prior.has(assetKey(layer)))writes.set(assetKey(layer),layer.visual)
    for(const version of layer.history??[])if(version.visual&&!prior.has(version.assetId))writes.set(version.assetId,version.visual)
  }
  await Promise.all([...writes].map(([key,visual])=>saveStoryVisual(bookKey,key,visual)))
}

export function releaseRemovedArt(bookKey:string,before:JournalDraft,after:JournalDraft){
  const active=storedKeys(after)
  for(const id of storedKeys(before))if(!active.has(id))void removeStoryVisual(bookKey,id).catch(()=>{})
}
