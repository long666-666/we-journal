import type { Archive, Contact, Message } from './types'

type Row = Record<string, unknown>
type IdHash = (value: string) => string
type Conversation = { session: string; name: string }
type Chunk = { file: string; count: number }
type Manifest = Conversation & { count: number; chunks: Chunk[] }

const chunkName = /^c\d+\.js$/i
const avatarPath = /^avatars\/[^/\\:?#]+\.(?:jpe?g|png|webp|gif)$/i

// Keep only a small, self-contained raster with each contact. Never follow the
// avatar_url field or open a path supplied by the export outside its own folder.
async function readAvatar(file: File): Promise<string | undefined> {
  if (!file.size) return
  const header = String.fromCharCode(...new Uint8Array(await file.slice(0, 12).arrayBuffer()))
  const type = header.startsWith('\xff\xd8\xff') ? 'jpeg'
    : header.startsWith('\x89PNG\r\n\x1a\n') ? 'png'
    : /^RIFF[\s\S]{4}WEBP/.test(header) ? 'webp'
    : /^GIF8[79]a/.test(header) ? 'gif' : undefined
  if (!type) return
  // A truncated download must not overwrite a previously imported, working avatar.
  const large = file.size > 1024 * 1024
  if (typeof createImageBitmap === 'function') {
    const image = await createImageBitmap(file)
    try {
      if (large) {
        const canvas = document.createElement('canvas')
        const ratio = Math.min(1, 256 / Math.max(image.width, image.height))
        canvas.width = Math.max(1, Math.round(image.width * ratio))
        canvas.height = Math.max(1, Math.round(image.height * ratio))
        const context = canvas.getContext('2d')
        if (!context) return
        context.drawImage(image, 0, 0, canvas.width, canvas.height)
        return canvas.toDataURL('image/webp', .9)
      }
    } finally { image.close() }
  } else if (large) return
  const bytes = new Uint8Array(await file.arrayBuffer())
  let data = ''
  for (let i = 0; i < bytes.length; i += 8192) data += String.fromCharCode(...bytes.subarray(i, i + 8192))
  return 'data:image/' + type + ';base64,' + btoa(data)
}

async function friendAvatar(rows: unknown[], session: string, files: Map<string, File>) {
  const attempted = new Set<File>()
  // Newer messages can reference a more recent avatar. Forwarded records often
  // bring several unrelated avatars into the same avatars/ folder.
  for (let index = rows.length - 1; index >= 0; index--) {
    const row = record(rows[index])
    if (!row || (row.is_sender !== false && row.is_sender !== 0) || label(row.sender_wxid) !== session) continue
    const path = label(row.avatar).replace(/\\/g, '/').replace(/^\.\//, '')
    if (!avatarPath.test(path)) continue
    const file = files.get(path.toLowerCase())
    if (!file || attempted.has(file)) continue
    attempted.add(file)
    const avatar = await readAvatar(file).catch(() => undefined)
    if (avatar) return avatar
  }
}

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
    let directory = path.slice(0, slash < 0 ? 0 : slash)
    let name = path.slice(slash + 1).toLowerCase()
    if (name !== 'index.html' && !chunkName.test(name)) {
      if (!/(?:^|\/)avatars$/i.test(directory) || !avatarPath.test('avatars/' + name)) continue
      directory = directory.replace(/(?:^|\/)avatars$/i, '')
      name = 'avatars/' + name
    }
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
    if (rows.length) {
      const archive = normalize(rows, manifest, hash)
      const contact = archive.contacts[0]
      if (contact.kind === 'private') {
        const avatar = await friendAvatar(rows, manifest.session, files)
        if (avatar) contact.avatar = avatar
      }
      archives.push(archive)
    }
  }
  if (!archives.length) {
    throw Error('没有找到 Moect 聊天记录。请选择包含 index.html 和 c000001.js 分片的导出文件夹。')
  }
  return archives
}
