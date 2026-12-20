import { isStoryVisual, type JournalDraft, type StoryVisual } from './draft'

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

export async function readStoryVisuals(bookKey: string): Promise<Record<string, StoryVisual>> {
  const rows: StoredVisual[] = await transact('readonly', store => store.index(bookIndex).getAll(bookKey))
  const visuals: Record<string, StoryVisual> = Object.create(null)
  for (const row of rows) {
    if (isStoryVisual(row.visual)) visuals[row.sectionId] = row.visual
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
  return {
    ...book,
    sections: book.sections.map(section => section.visual && durableIds.has(section.id)
      ? { ...section, visual: undefined, visualStored: true }
      : section),
  }
}
