import type { Archive, Contact, Message } from './types'
import { readMoectExports } from './moect'

const storageKey = 'wejourney.archive.v1'
const databaseName = 'wejourney.archive'
const archiveStore = 'archives'
const archiveKey = 'current'
const emptyArchive: Archive = { contacts: [], messages: [] }
type Row = Record<string, unknown>

function object(value: unknown): value is Row {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function label(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function required(value: unknown, field: string): string {
  const result = label(value)
  if (!result) throw Error(`缺少有效的 ${field}。`)
  return result
}

// Two independent 32-bit hashes keep derived keys stable across browser sessions.
// Merge still compares the underlying message before accepting a duplicate key.
function hash(text: string): string {
  let first = 2166136261, second = 5381
  for (let i = 0; i < text.length; i++) {
    first = Math.imul(first ^ text.charCodeAt(i), 16777619)
    second = Math.imul(second, 33) ^ text.charCodeAt(i)
  }
  return (first >>> 0).toString(36) + '-' + (second >>> 0).toString(36)
}

function timestamp(input: unknown): string {
  const raw = required(input, 'at（日期时间）')
  const match = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d{1,3})?(Z|[+-]\d{2}:\d{2})?$/i.exec(raw)
  if (!match) throw Error(`日期时间格式无效：${raw}。示例：2026-03-16 22:14。`)
  const [, year, month, day, hour, minute, seconds = '00', zone] = match
  const daysInMonth = new Date(Date.UTC(+year, +month, 0)).getUTCDate()
  if (+month < 1 || +month > 12 || +day < 1 || +day > daysInMonth || +hour > 23 || +minute > 59 || +seconds > 59) {
    throw Error(`无效的日期时间：${raw}。`)
  }
  const local = `${year}-${month}-${day}T${hour}:${minute}:${seconds}`
  if (!zone) return local
  // Tagged instants are presented on the same Beijing-time calendar as local exports.
  const ms = Date.parse(local + zone.toUpperCase())
  if (!Number.isFinite(ms)) throw Error(`无法识别日期的时区：${raw}。`)
  return new Date(ms + 8 * 3600000).toISOString().slice(0, 19)
}

/** Calendar key (YYYY-MM-DD) for a normalized archive timestamp. */
export function formatDay(at: string): string {
  return at.slice(0, 10)
}

function parseContact(value: unknown): Contact {
  if (!object(value)) throw Error('联系人必须是对象。')
  const id = required(value.id, '联系人 id'), name = required(value.name, '联系人 name')
  if (value.kind !== undefined && value.kind !== 'private' && value.kind !== 'group') {
    throw Error(`联系人“${name}”的 kind 应为 private 或 group。`)
  }
  const contact: Contact = { id, name, kind: value.kind === 'group' ? 'group' : 'private' }
  if (typeof value.affinity === 'number' && Number.isFinite(value.affinity) && value.affinity >= 0 && value.affinity <= 100) {
    contact.affinity = value.affinity
  }
  for (const field of ['avatar', 'portrait'] as const) {
    const image = label(value[field])
    // Preserve packaged art and local Moect avatars on archive round trips.
    // Imported paths and remote URLs must never trigger third-party requests.
    if (/^\/art\/[a-z0-9_-]+\.(?:webp|png|jpe?g)$/i.test(image)) contact[field] = image
    if (field === 'avatar' && image.length <= 1_400_000 &&
      /^data:image\/(?:png|jpeg|webp|gif);base64,[a-zA-Z0-9+/]+={0,2}$/.test(image)) contact.avatar = image
  }
  return contact
}

function parseMessages(rows: unknown[], contacts: Contact[], fileName: string, declared: boolean): Archive {
  const lookup = new Map(contacts.map(c => [c.id, c]))
  if (lookup.size !== contacts.length) throw Error('联系人 id 重复。')
  const occurrences = new Map<string, number>()
  const defaultName = fileName.split(/[\\/]/).pop()?.replace(/\.[^.]+$/, '') || '聊天记录'
  const messages: Message[] = []
  for (const [index, row] of rows.entries()) {
    try {
      if (!object(row)) throw Error('消息必须是对象。')
      const name = label(row.contactName) || defaultName
      const contactId = label(row.contactId) || (contacts.length === 1 && declared ? contacts[0].id : 'import-' + hash(name))
      if (!lookup.has(contactId)) {
        if (declared) throw Error(`contactId “${contactId}” 未在 contacts 中声明。`)
        lookup.set(contactId, parseContact({ id: contactId, name: label(row.contactName) || label(row.contactId) || name, kind: row.kind }))
      }
      if (row.sender !== 'self' && row.sender !== 'other') throw Error('sender 应为 self 或 other。')
      if (typeof row.text !== 'string' || !row.text.trim()) throw Error('消息正文 text 为空。')
      const at = timestamp(row.at)
      const senderName = label(row.senderName)
      let id = label(row.id)
      if (!id) {
        const key = hash(JSON.stringify([contactId, at, row.sender, senderName, row.text]))
        const count = (occurrences.get(key) ?? 0) + 1
        occurrences.set(key, count)
        id = 'msg-' + key + '-' + count
      }
      messages.push({
        id, contactId, sender: row.sender, text: row.text, at,
        ...(senderName ? { senderName } : {}),
      })
    } catch (error) {
      throw Error(`第 ${index + 1} 条消息：${error instanceof Error ? error.message : '格式错误。'}`)
    }
  }
  return mergeArchive({ contacts: [], messages: [] }, { contacts: [...lookup.values()], messages })
}

function json(raw: string, where: string): unknown {
  try { return JSON.parse(raw) } catch { throw Error(`${where}不是有效的 JSON，请检查引号和逗号。`) }
}

function parseText(raw: string, fileName: string): Archive {
  // Also accepts [YYYY-MM-DD HH:mm] 名称: 内容. Newlines continue the last message.
  const header = /^\s*\[?(\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(?::\d{2})?)\]?\s+([^:：\t]+?)\s*[:：]\s?(.*)$/
  const rows: Array<{ at: string; name: string; text: string }> = []
  const names = new Set<string>()
  for (const [index, line] of raw.split(/\r?\n/).entries()) {
    const match = header.exec(line)
    if (match) {
      const name = match[2].trim()
      if (name !== '我') names.add(name)
      rows.push({ at: match[1], name, text: match[3] })
    } else if (rows.length) {
      rows[rows.length - 1].text += '\n' + line
    } else if (line.trim()) {
      throw Error(`TXT 第 ${index + 1} 行缺少时间和发言人。示例：2026-03-16 22:14 阿远: 今年真去。`)
    }
  }
  if (!rows.length) throw Error('TXT 中没有找到聊天消息。')
  if (names.size > 1) throw Error('TXT 目前支持双人聊天，请将自己的发言人写作“我”；群聊可以用 JSON 导入。')
  const contactName = [...names][0] || fileName.replace(/\.txt$/i, '')
  return parseMessages(rows.map(row => ({
    at: row.at, contactName, sender: row.name === '我' ? 'self' : 'other', text: row.text.trimEnd(),
  })), [], fileName, false)
}

/** Accept a JSON archive or message array, JSONL message rows, or timestamped two-person TXT. */
export function parseArchive(raw: string, fileName: string): Archive {
  const input = raw.replace(/^\uFEFF/, '').trim()
  if (!input) throw Error('文件为空。')
  const extension = fileName.toLowerCase().split('.').pop()
  if (extension === 'txt') return parseText(input, fileName)
  if (extension === 'jsonl' || extension === 'ndjson') {
    const rows = input.split(/\r?\n/).flatMap((line, i) => line.trim() ? [json(line, `第 ${i + 1} 行`)] : [])
    return parseMessages(rows, [], fileName, false)
  }
  if (extension !== 'json') throw Error('请选择 JSON、JSONL 或 TXT 聊天文件。')
  const data = json(input, '文件')
  if (Array.isArray(data)) return parseMessages(data, [], fileName, false)
  if (!object(data) || !Array.isArray(data.contacts) || !Array.isArray(data.messages)) {
    throw Error('JSON 应包含 contacts 和 messages 两个数组，或直接提供消息数组。')
  }
  return parseMessages(data.messages, data.contacts.map(parseContact), fileName, true)
}

export async function readMoectDirectory(files: File[]): Promise<Archive> {
  const archives = await readMoectExports(files, hash)
  return archives.reduce(mergeArchive, { contacts: [], messages: [] })
}

export function mergeArchive(base: Archive, incoming: Archive): Archive {
  const contacts = new Map(base.contacts.map(c => [c.id, c]))
  for (const person of incoming.contacts) {
    const known = contacts.get(person.id)
    if (known && known.kind !== person.kind) throw Error(`联系人编号“${person.id}”同时用于好友和群聊。`)
    contacts.set(person.id, { ...known, ...person })
  }
  const messages = new Map(base.messages.map(m => [m.id, m]))
  for (const msg of incoming.messages) {
    if (!contacts.has(msg.contactId)) throw Error(`找不到消息所属的联系人“${msg.contactId}”。`)
    const previous = messages.get(msg.id)
    if (previous && (previous.contactId !== msg.contactId || previous.sender !== msg.sender ||
      previous.text !== msg.text || previous.at !== msg.at ||
      (previous.senderName && msg.senderName && previous.senderName !== msg.senderName))) {
      throw Error(`消息编号“${msg.id}”对应不同内容，请核对后再导入。`)
    }
    if (!previous || (!previous.senderName && msg.senderName)) messages.set(msg.id, msg)
  }
  // A stable sort preserves the original order of messages sharing the same second.
  return { contacts: [...contacts.values()], messages: [...messages.values()].sort((a, b) => a.at.localeCompare(b.at)) }
}

function readLegacyArchive(): Archive | null {
  try {
    const stored = globalThis.localStorage?.getItem(storageKey)
    if (stored) return parseArchive(stored, 'archive.json')
  } catch {
    // Browsers can disable storage in private or restricted contexts.
  }
  return null
}

function openArchiveDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) {
      reject(Error('当前浏览器未启用本地档案存储。'))
      return
    }
    const request = globalThis.indexedDB.open(databaseName, 1)
    request.onupgradeneeded = () => request.result.createObjectStore(archiveStore)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(Error('无法打开本地档案，请检查浏览器的存储权限。'))
  })
}

function loadOrMergeArchive(incoming: Archive): Promise<{ archive: Archive; added: number }>
function loadOrMergeArchive(): Promise<{ archive: Archive | null; added: number }>
async function loadOrMergeArchive(incoming?: Archive): Promise<{ archive: Archive | null; added: number }> {
  const database = await openArchiveDatabase()
  try {
    return await new Promise((resolve, reject) => {
      // Import and first-run migration share the lock across tabs.
      const transaction = database.transaction(archiveStore, 'readwrite')
      const store = transaction.objectStore(archiveStore)
      const request = store.get(archiveKey)
      let result: { archive: Archive | null; added: number }
      let failure: unknown
      request.onsuccess = () => {
        try {
          const saved = request.result as Archive | undefined
          const base = saved ?? readLegacyArchive()
          const archive = incoming ? mergeArchive(base ?? emptyArchive, incoming) : base
          if (archive && (incoming || !saved)) store.put(archive, archiveKey)
          result = { archive, added: (archive?.messages.length ?? 0) - (base?.messages.length ?? 0) }
        } catch (error) {
          failure = error
          transaction.abort()
        }
      }
      transaction.oncomplete = () => resolve(result)
      transaction.onabort = () => reject(failure ?? Error('无法保存本地档案，请检查浏览器的存储空间和权限。'))
    })
  } finally {
    database.close()
  }
}

export async function readArchive(): Promise<Archive | null> {
  return (await loadOrMergeArchive()).archive
}

export function mergeStoredArchive(incoming: Archive): Promise<{ archive: Archive; added: number }> {
  return loadOrMergeArchive(incoming)
}
