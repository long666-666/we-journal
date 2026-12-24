import type { Contact, Message } from '../../domain/types'
import { formatDay } from '../../domain/archive'
import { isEditorialMessage } from '../../domain/editorialMessages'
import { isJournalArtwork, isJournalTheme, type JournalTheme } from '../../domain/journalTheme'

export type JournalAccent = 'quote' | 'ticket' | 'receipt' | 'none'
export const jacketNames = {
  sea: '晴日海岸', noodles: '一碗热面', flowers: '春日来信', moon: '月下灯火', bicycle: '单车时光', cake: '草莓蛋糕',
} as const
export type Jacket = keyof typeof jacketNames
export function isJacket(value: unknown): value is Jacket {
  return typeof value === 'string' && Object.hasOwn(jacketNames, value)
}
export type StoryIllustrationLayout = 'illustration-top' | 'illustration-bottom' | 'illustration-margin'

export type StoryVisual =
  | { kind?: undefined; theme: JournalTheme; layout: StoryIllustrationLayout; artwork: string }
  | { kind: 'object'; objectPlacement: 'side' | 'inline'; artwork: string; scene?: boolean }

export function chapterArtId(sectionId: string) {
  return JSON.stringify(['chapter-art', sectionId])
}

export interface JournalEntry {
  id: string
  date: string
  text: string
  sourceId?: string
  sourceIds?: string[]
}

export type ArtVersion = {
  assetId: string
  savedAt: number
  visual?: StoryVisual
  artLayout?: 'auto' | 'left' | 'right' | 'wide'
  artCrop?: 'full' | { x: number; y: number; width: number; height: number }
  placement?: PaperPlacement
}

export interface Illustration {
  id: string
  assetId?: string
  history?: ArtVersion[]
  artLayout?: ArtVersion['artLayout']
  artCrop?: ArtVersion['artCrop']
  visual?: StoryVisual
  visualStored?: boolean
}

export interface PageIllustration extends Illustration {
  entryId:string
  offset:number
  anchor:string
}

// Coordinates are relative to the paper width. The text anchor follows a
// continuation when an illustration or a paragraph changes the pagination.
export interface PaperNote {
  id: string
  text: string
  ink: 'blue' | 'rust' | 'green' | 'graphite'
  x: number
  y: number
  width: number
  anchor?: { partId: string; entryId?: string; offset: number; excerpt: string }
}

export interface JournalSection extends Illustration {
  id: string
  eventIds?: string[]
  title: string
  entries: JournalEntry[]
  accent: JournalAccent
  accentText: string
  accentAfter: number
  note?: string
  textOnly?:boolean
  pageArt?:PageIllustration[]
  notes?: PaperNote[]
  visualJobId?: string
}

export interface PaperPlacement {
  x: number
  y: number
  scale: number
  frame?: { x: number; y: number; width: number }
  hidden?: boolean
}

export type PaperPlacements = Record<string, PaperPlacement>

export interface JournalDraft {
  version: 1
  jacket?: Jacket
  updatedAt?: number
  paperStock?: 'grid' | 'dots' | 'lined'
  title: string
  coverTitle: string
  coverCaption: string
  coverNotes?: PaperNote[]
  closingNote: string
  sections: JournalSection[]
  appliedJobIds?: string[]
  placements?: PaperPlacements
  theme?: JournalTheme
  artwork?: string
}

const accentOptions: JournalAccent[] = ['none', 'quote', 'ticket', 'receipt']
const illustrationLayouts: StoryIllustrationLayout[] = ['illustration-top', 'illustration-bottom', 'illustration-margin']

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isEntry(value: unknown): value is JournalEntry {
  return record(value) && typeof value.id === 'string' && typeof value.date === 'string' &&
    typeof value.text === 'string' && (typeof value.sourceId === 'string' || value.sourceId === undefined) &&
    optionalIds(value.sourceIds)
}

function optionalIds(value: unknown) {
  return value === undefined || (Array.isArray(value) && value.every(id => typeof id === 'string'))
}

function validNotes(value: unknown) {
  return value === undefined || Array.isArray(value) && value.every(note => record(note) &&
    typeof note.id === 'string' && note.id.length > 0 && typeof note.text === 'string' &&
    typeof note.ink === 'string' && ['blue','rust','green','graphite'].includes(note.ink) &&
    typeof note.x === 'number' && note.x >= 0 && note.x <= 100 &&
    typeof note.y === 'number' && note.y >= 0 && note.y <= 134 &&
    typeof note.width === 'number' && note.width > 0 && note.width <= 100 &&
    (note.anchor === undefined || record(note.anchor) && typeof note.anchor.partId === 'string' &&
      (note.anchor.entryId === undefined || typeof note.anchor.entryId === 'string') &&
      typeof note.anchor.offset === 'number' && Number.isSafeInteger(note.anchor.offset) && note.anchor.offset >= 0 &&
      typeof note.anchor.excerpt === 'string'))
}

function isCrop(value: unknown) {
  if (value === undefined || value === 'full') return true
  if (!record(value)) return false
  const { x, y, width, height } = value
  return typeof x === 'number' && x >= 0 && typeof y === 'number' && y >= 0 &&
    typeof width === 'number' && width >= .05 && typeof height === 'number' && height >= .05 &&
    x + width <= 1.00001 && y + height <= 1.00001
}

function illustration(value: Record<string,unknown>) {
  return isCrop(value.artCrop) &&
    (value.artLayout===undefined||['auto','left','right','wide'].includes(String(value.artLayout)))&&
    (value.visual===undefined||isStoryVisual(value.visual))&&
    (value.visualStored===undefined||typeof value.visualStored==='boolean')&&
    (value.assetId===undefined||typeof value.assetId==='string')&&
    (value.history===undefined||Array.isArray(value.history)&&value.history.every(v=>record(v)&&typeof v.assetId==='string'&&
      Number.isFinite(v.savedAt)&&isCrop(v.artCrop)&&(v.visual===undefined||isStoryVisual(v.visual))&&
      (v.placement===undefined||isPlacement(v.placement))))
}

function isSection(value: unknown): value is JournalSection {
  return record(value) && typeof value.id === 'string' && typeof value.title === 'string' &&
    optionalIds(value.eventIds) && Array.isArray(value.entries) && value.entries.every(isEntry) &&
    accentOptions.includes(value.accent as JournalAccent) &&
    typeof value.accentText === 'string' && Number.isInteger(value.accentAfter) &&
    (value.note === undefined || typeof value.note === 'string') &&
    illustration(value) && validNotes(value.notes) &&
    (value.textOnly===undefined||typeof value.textOnly==='boolean')&&
    (value.pageArt===undefined||Array.isArray(value.pageArt)&&value.pageArt.every(a=>record(a)&&typeof a.id==='string'&&
      typeof a.entryId==='string'&&typeof a.anchor==='string'&&typeof a.offset==='number'&&Number.isSafeInteger(a.offset)&&a.offset>=0&&illustration(a)))&&
    (value.visualJobId === undefined || typeof value.visualJobId === 'string')
}

export function isStoryVisual(value: unknown): value is StoryVisual {
  if (!record(value) || !isJournalArtwork(value.artwork)) return false
  return value.kind === 'object' ? (value.scene === undefined || typeof value.scene === 'boolean') &&
    (value.objectPlacement === 'side' || value.objectPlacement === 'inline') :
    value.kind === undefined && isJournalTheme(value.theme) &&
      illustrationLayouts.includes(value.layout as StoryIllustrationLayout)
}

function isPlacement(value: unknown): value is PaperPlacement {
  return record(value) && typeof value.x === 'number' && Number.isFinite(value.x) &&
    typeof value.y === 'number' && Number.isFinite(value.y) &&
    typeof value.scale === 'number' && value.scale >= .35 && value.scale <= 3 &&
    (value.frame === undefined || (record(value.frame) && Number.isFinite(value.frame.x) &&
      Number.isFinite(value.frame.y) && typeof value.frame.width === 'number' && value.frame.width > 0 && value.frame.width <= 620)) &&
    (value.hidden === undefined || typeof value.hidden === 'boolean')
}

export function isJournalDraft(value: unknown): value is JournalDraft {
  return record(value) && value.version === 1 &&
    (value.jacket === undefined || isJacket(value.jacket)) &&
    (value.updatedAt === undefined || Number.isFinite(value.updatedAt)) &&
    (value.paperStock === undefined || (typeof value.paperStock === 'string' && ['grid', 'dots', 'lined'].includes(value.paperStock))) &&
    optionalIds(value.appliedJobIds) && validNotes(value.coverNotes) &&
    [value.title, value.coverTitle, value.coverCaption, value.closingNote].every((item) => typeof item === 'string') &&
    Array.isArray(value.sections) && value.sections.length > 0 && value.sections.every(isSection) &&
    (value.theme === undefined || isJournalTheme(value.theme)) &&
    (value.artwork === undefined || isJournalArtwork(value.artwork)) &&
    (value.placements === undefined || (record(value.placements) && !Array.isArray(value.placements) &&
      Object.values(value.placements).every(isPlacement)))
}

const demoSections: JournalSection[] = [
  {
    id: 'qingdao-plan', eventIds: ['demo-qingdao'], title: '那份去年的攻略', accent: 'quote', accentText: '今年真去。', accentAfter: 1,
    entries: [
      { id: 'plan-1', date: '2025-03-12', sourceId: 'ayuan-20250312', text: '阿远发来一家青旅，说推开窗就能见到海。我问他订没订。他说先收藏，等五一。' },
      { id: 'plan-2', date: '2025-04-28', sourceId: 'ayuan-20250428', text: '又翻出那家青旅。这回先看车票，聊着聊着却转到了晚饭吃什么。' },
      { id: 'plan-3', date: '2026-03-16', sourceId: 'ayuan-20260316', text: '隔年三月，他又说今年真去。我回他，把去年那个攻略发我，别重新做了。' },
    ],
  },
  {
    id: 'qingdao-ticket', title: '改不完的攻略', accent: 'ticket', accentText: '青岛｜待出票', accentAfter: 0,
    entries: [
      { id: 'ticket-1', date: '2026-04-09', sourceId: 'ayuan-20260409', text: '阿远把去年的文件发来，名字叫「青岛_最终版」。我打开一看，青旅还是那家，只有日期改成了暑假。' },
      { id: 'ticket-2', date: '2026-07-18', sourceId: 'ayuan-20260718', text: '本来都在看车次了。偏偏我临时要补课，他周六也走不开。两班车的截图留在聊天里，谁也没点付款。' },
    ],
  },
  {
    id: 'qingdao-seafood', title: '校门口也有青岛', accent: 'receipt', accentText: '青岛海鲜｜鱿鱼 × 2｜炒蛤蜊 × 1', accentAfter: 0,
    entries: [
      { id: 'seafood-1', date: '2026-09-12', sourceId: 'ayuan-20260912', text: '开学后，阿远拍了张校门口的招牌，上面写着「青岛海鲜」。他说：「先来个近的。」那天我们点了鱿鱼和蛤蜊。' },
      { id: 'seafood-2', date: '2026-11-20', sourceId: 'ayuan-20261120', text: '第四次去，老板见我们进门就问：「还是老样子？」回宿舍我翻到那份攻略，发现自己一直没舍得删。' },
    ],
  },
]

function excerpts(contact: Contact, messages: Message[]): JournalSection[] {
  const candidates = messages
    .filter((message) => message.contactId === contact.id && isEditorialMessage(message))
    .sort((left, right) => left.at.localeCompare(right.at))
  const sampled = candidates.filter((_, index) => index % Math.max(1, Math.ceil(candidates.length / 9)) === 0)
  const entries = sampled.map((message): JournalEntry => ({
    id: message.id,
    date: formatDay(message.at),
    text: message.text.length > 280 ? message.text.slice(0, 280).trimEnd() + '…' : message.text,
    sourceId: message.id,
  }))
  return [{ id: 'local-excerpts', title: '从聊天里留下的几句话', entries, accent: 'none', accentText: '', accentAfter: 0 }]
}

export function createJournalDraft(contact: Contact, messages: Message[], demo = false): JournalDraft {
  return {
    version: 1,
    title: demo ? '我和阿远的回忆册' : '我与' + contact.name + '的回忆册',
    coverTitle: demo ? '今年真去。' : '从聊天写起',
    coverCaption: demo ? '一直没寄出的青岛明信片' : '整理自本地聊天摘录',
    closingNote: demo ? '青岛还没去，老板已经认得我们了。' : '',
    sections: demo ? demoSections : excerpts(contact, messages),
  }
}

export function journalKey(contactId: string, demo = false) {
  if (!demo && contactId === 'ayuan') return 'wejourney.journal.archive.v1.' + contactId
  return 'wejourney.journal.v1.' + contactId
}

export function readJournalDraft(contactId: string, demo = false) {
  try {
    const raw = localStorage.getItem(journalKey(contactId, demo))
    const parsed: unknown = raw ? JSON.parse(raw) : undefined
    if (isJournalDraft(parsed)) return parsed
  } catch {
    // Unavailable storage still permits reading the generated draft in the current session.
  }
}
