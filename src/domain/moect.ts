import type { Archive, Contact, Message } from './types'

type Row = Record<string, unknown>
type IdHash = (value: string) => string
type Conversation = { session: string; name: string }
type Chunk = { file: string; count: number }
type Manifest = Conversation & { count: number; chunks: Chunk[] }

const chunkName = /^c\d+\.js$/i

function record(value: unknown): Row | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Row : undefined
}

function label(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function integer(value: unknown): string {
  if (typeof value === 'number' && Number.isSafeInteger(value)) return String(value)
  return typeof value === 'string' && /^-?\d+$/.test(value) ? value : ''
}

function isSender(value: unknown): value is boolean | 0 | 1 {
  return typeof value === 'boolean' || value === 0 || value === 1
}

function resemblesMessage(value: unknown): boolean {
  const row = record(value)
  return Boolean(row && isSender(row.is_sender) && (integer(row.create_time) || label(row.time_str))
    && (label(row.session) || 'local_id' in row || 'server_id' in row))
}

function messageTime(row: Row): string {
  const timestamp = Number(integer(row.create_time))
  if (timestamp > 0) {
    const millis = timestamp < 100_000_000_000 ? timestamp * 1000 : timestamp
    const date = new Date(millis + 8 * 3_600_000)
    if (Number.isFinite(date.valueOf()) && date.getUTCFullYear() <= 9999) return date.toISOString().slice(0, 19)
  }
  const time = label(row.time_str).replace(' ', 'T')
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/.test(time)) {
    const full = time.length === 16 ? time + ':00' : time
    const date = new Date(full + 'Z')
    if (Number.isFinite(date.valueOf()) && date.toISOString().startsWith(full)) return full
  }
  throw Error('Moect 记录中存在无效的消息时间。')
}

const fallbackByType: Record<string, string> = {
  '1': '文本消息', '3': '图片', '34': '语音', '43': '视频', '47': '表情',
  '48': '位置', '49': '应用消息', '50': '通话', '10000': '系统消息',
}

function messageText(row: Row): string {
  if (typeof row.text === 'string' && row.text.trim()) return row.text
  return `[${label(row.type_name) || fallbackByType[integer(row.type)] || '非文本消息'}]`
}

function normalize(rows: unknown[], conversation: Conversation | undefined, hash: IdHash): Archive {
  const contacts = new Map<string, Contact>()
  const messages: Message[] = []
  const occurrences = new Map<string, number>()

  for (const value of rows) {
    const row = record(value)
    if (!row || !resemblesMessage(row)) throw Error('Moect 导出包含无法识别的消息结构。')
    const originalSession = label(row.session)
    const session = conversation?.session || originalSession
    if (!session || (originalSession && originalSession !== session)) {
      throw Error('Moect 消息的会话与导出清单不一致。')
    }

    const contactId = 'moect-' + hash(session)
    const group = /@chatroom$/i.test(session)
    const sender = row.is_sender === true || row.is_sender === 1 ? 'self' : 'other'
    const displaySender = label(row.sender)
    const currentContact = contacts.get(contactId)
    const otherParticipant = sender === 'other' && !group && displaySender && displaySender !== label(row.sender_wxid)
      ? displaySender : ''
    if (!currentContact || (currentContact.name === (group ? '微信群聊' : '微信联系人') && otherParticipant)) {
      const name = conversation?.name || label(row.session_name) || otherParticipant || (group ? '微信群聊' : '微信联系人')
      contacts.set(contactId, { id: contactId, name, kind: group ? 'group' : 'private' })
    }

    const at = messageTime(row)
    const text = messageText(row)
    const serverId = integer(row.server_id)
    const localId = integer(row.local_id)
    let key = serverId && serverId !== '0' ? 'server-' + serverId : ''
    if (!key && localId && localId !== '0') key = 'local-' + integer(row.shard) + '-' + localId
    if (!key) {
      const content = hash(JSON.stringify([contactId, at, sender, label(row.sender_wxid), text]))
      const occurrence = (occurrences.get(content) ?? 0) + 1
      occurrences.set(content, occurrence)
      key = 'content-' + content + '-' + occurrence
    }
    const senderName = group && sender === 'other' && displaySender && displaySender !== label(row.sender_wxid)
      ? displaySender : ''
    messages.push({ id: contactId + '-' + key, contactId, sender, text, at, ...(senderName ? { senderName } : {}) })
  }

  return { contacts: [...contacts.values()], messages }
}

function parseManifest(raw: string): Manifest {
  // Moect writes its manifest as a single JSON assignment in the offline HTML.
  // Retain the file as text so it cannot execute scripts or load resources.
  const assignment = /^\s*const\s+manifest\s*=\s*(\{[^\r\n]*\})[ \t]*;/m.exec(raw)
  let data: Row | undefined
  try {
    data = assignment ? record(JSON.parse(assignment[1])) : undefined
  } catch {
    throw Error('Moect 离线目录的清单不是有效的 JSON。')
  }
  const session = label(data?.session)
  const name = label(data?.name)
  const count = data?.count
  if (!data || label(data.application).toLowerCase() !== 'moect' || !session || !name
    || typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0 || !Array.isArray(data.chunks)) {
    throw Error('没有找到有效的 Moect 离线聊天清单。')
  }
  const chunks = data.chunks.map((value): Chunk => {
    const chunk = record(value)
    const file = label(chunk?.file).toLowerCase()
    const count = chunk?.count
    if (!chunkName.test(file) || typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0) {
      throw Error('Moect 离线聊天清单包含无效的分片。')
    }
    return { file, count }
  })
  if (new Set(chunks.map(chunk => chunk.file)).size !== chunks.length
    || chunks.reduce((total, chunk) => total + chunk.count, 0) !== count) {
    throw Error('Moect 离线聊天清单的分片数量不一致。')
  }
  return { session, name, count, chunks }
}

function parseChunk(raw: string, expected: Chunk): unknown[] {
  const assignment = /^\s*window\.__wxChunk\s*=\s*(\[[\s\S]*\])\s*;?\s*$/.exec(raw)
  let rows: unknown
  try {
    rows = assignment ? JSON.parse(assignment[1]) : undefined
  } catch {
    throw Error(`Moect 消息分片 ${expected.file} 不是有效的 JSON。`)
  }
  if (!Array.isArray(rows) || rows.length !== expected.count) {
    throw Error(`Moect 消息分片 ${expected.file} 内容缺失或格式无效。`)
  }
  return rows
}

/** Decode Moect's offline HTML export without opening the index or running its scripts. */
export async function readMoectExports(files: File[], hash: IdHash): Promise<Archive[]> {
  const directories = new Map<string, Map<string, File>>()
  for (const file of files) {
    const path = (file.webkitRelativePath || file.name).replace(/\\/g, '/')
    const slash = path.lastIndexOf('/')
    const directory = path.slice(0, slash < 0 ? 0 : slash)
    const name = path.slice(slash + 1).toLowerCase()
    if (name !== 'index.html' && !chunkName.test(name)) continue
    const related = directories.get(directory) ?? new Map<string, File>()
    if (related.has(name)) throw Error('所选 Moect 导出中包含重名文件。')
    related.set(name, file)
    directories.set(directory, related)
  }

  const archives: Archive[] = []
  for (const files of directories.values()) {
    if (![...files.keys()].some(name => chunkName.test(name))) continue
    const index = files.get('index.html')
    if (!index) throw Error('所选 Moect 导出缺少分片同目录的 index.html。')
    const manifest = parseManifest(await index.text())
    const rows: unknown[] = []
    for (const chunk of manifest.chunks) {
      const file = files.get(chunk.file)
      if (!file) throw Error(`所选 Moect 导出缺少分片 ${chunk.file}。`)
      for (const message of parseChunk(await file.text(), chunk)) rows.push(message)
    }
    if (rows.length) archives.push(normalize(rows, manifest, hash))
  }
  if (!archives.length) {
    throw Error('没有找到 Moect 聊天记录。请选择包含 index.html 和 c000001.js 分片的导出文件夹。')
  }
  return archives
}
