import type { Archive, Contact } from '../../domain/types'
import { isJournalArtwork } from '../../domain/journalTheme'
import { createJournalDraft, isJacket, jacketNames, journalKey, readJournalDraft,
  type Jacket, type JournalDraft } from '../journal/draft'

export type JacketFields = Pick<JournalDraft, 'coverTitle' | 'jacket' | 'artwork' | 'updatedAt'>
type Bookmark = { page: number; sectionId?: string; readAt: number }
export type ShelfBook = {
  contact: Contact
  key: string
  demo: boolean
  title: string
  style: Jacket
  chosen?: Jacket
  artwork?: string
  chapters: number
  chapter: number
  updated: number
  readAt: number
}

function readItem(key: string) {
  try { return JSON.parse(localStorage.getItem(key) ?? 'null') } catch { return null }
}

// Before a first draft exists, keep only the cover. Editing the jacket must
// neither create a chapter nor freeze the local chat excerpts as diary prose.
export function pendingJacket(key: string): JacketFields | undefined {
  const value = readItem(key + '.jacket')
  if (!value || typeof value.coverTitle !== 'string' || value.coverTitle.length > 18) return
  return {
    coverTitle: value.coverTitle,
    jacket: isJacket(value.jacket) ? value.jacket : undefined,
    artwork: isJournalArtwork(value.artwork) ? value.artwork : undefined,
    updatedAt: Number.isFinite(value.updatedAt) ? value.updatedAt : undefined,
  }
}

export function saveJacket(book: ShelfBook, fields: JacketFields) {
  const latest = readJournalDraft(book.contact.id, book.demo)
  const changes = { ...fields, updatedAt: Date.now() }
  if (!latest) {
    localStorage.setItem(book.key + '.jacket', JSON.stringify(changes))
    return
  }
  const placements = { ...latest.placements }
  delete placements[JSON.stringify(['cover', 'art'])]
  delete placements[JSON.stringify(['cover', 'title'])]
  localStorage.setItem(book.key, JSON.stringify({ ...latest, ...changes, placements }))
}

export function readBookmark(key: string): Bookmark | undefined {
  const item = readItem(key + '.bookmark')
  if (item && Number.isSafeInteger(item.page) && item.page >= 0 && Number.isFinite(item.readAt)) return item
}

export function saveBookmark(key: string, page: number, sectionId?: string) {
  try {
    localStorage.setItem(key + '.bookmark', JSON.stringify({ page, sectionId, readAt: Date.now() }))
  } catch { /* Session page navigation is still available. */ }
}

export const styles = Object.keys(jacketNames) as Jacket[]
const themes: Record<Jacket, RegExp> = {
  sea: /青岛|海边|海岸|旅行|海风|海岛|沙滩|灯塔|旅游/,
  noodles: /吃饭|食堂|面馆|火锅|夜宵|美食|聚餐|拉面|宵夜|饭搭子/,
  flowers: /书信|来信|春天|春日|鲜花|花束|花店|图书馆|寄信|毕业/,
  moon: /深夜|失眠|半夜|凌晨|睡不着|月亮|晚安|夜聊|星空|零点/,
  bicycle: /自行车|骑车|骑行|单车|放学|散步|操场|回家|公园|上学/,
  cake: /生日|蛋糕|甜品|草莓|庆祝|奶茶|烘焙|甜点/,
}

export function getBooks(archive: Archive, demo: boolean): ShelfBook[] {
  const latest = new Map<string, string>()
  for (const { contactId, at } of archive.messages) {
    if ((latest.get(contactId) ?? '') < at) latest.set(contactId, at)
  }
  const seen = new Map<Jacket, number>()
  return archive.contacts.filter(person => person.kind === 'private').map(contact => {
    const example = demo && contact.id === 'ayuan'
    const key = journalKey(contact.id, example)
    const saved = readJournalDraft(contact.id, example)
    const draft = saved ?? (example ? createJournalDraft(contact, [], true) : undefined)
    const cover = saved ?? pendingJacket(key) ?? draft
    const chapters = draft?.sections.filter(section => section.id !== 'local-excerpts') ?? []
    const mark = readBookmark(key)
    const chapter = chapters.findIndex(section => section.id === mark?.sectionId) + 1
    const raw = cover?.coverTitle?.trim()
    const title = raw && raw !== '从聊天写起' ? raw :
      chapters.length ? (draft?.title.trim() || chapters[0].title) : '和' + contact.name + '的日常'
    // Match edited titles and chapter names locally. Only balance the unused
    // covers when the book has no strong theme; sorting never changes them.
    const hints = [title, ...chapters.map(section => section.title)].join(' ')
    const used = (style: Jacket) => seen.get(style) ?? 0
    const score = (style: Jacket) => (themes[style].test(title) ? 10 : themes[style].test(hints) ? 4 : 0) - used(style)
    const style = cover?.jacket ?? styles.reduce((best, next) => score(next) > score(best) ? next : best)
    if (!cover?.artwork || cover.jacket) seen.set(style, used(style) + 1)
    return {
      contact, key, demo: example, title, style, chosen: cover?.jacket, artwork: cover?.artwork,
      chapters: chapters.length, chapter,
      updated: cover?.updatedAt ?? (Date.parse(latest.get(contact.id) ?? '') || 0),
      readAt: mark?.readAt ?? 0,
    }
  })
}
