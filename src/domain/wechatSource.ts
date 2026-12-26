import type { Archive } from './types'
import { parseArchive } from './archive'

export interface LocalWechatAccount {
  id: string
  wxid: string
  dbCount: number
  hasKey: boolean
  updatedAt: string | null
  archiveReady: boolean
}

export interface LocalWechatStatus {
  ok: true
  supported: boolean
  platform: string
  dll: { found: boolean; path: string | null; source: string | null }
  wechat: { running: boolean; processCount: number }
  accounts: LocalWechatAccount[]
  murmurKeyAdopted?: string[]
  searchedRoots?: string[]
  stateDirectory: string
  busy?: boolean
}

export interface LocalWechatCaptureResult {
  ok: true
  captured: boolean
  source?: 'memory-cfg' | 'hook' | 'murmur-saved' | 'saved' | string
  matchedAccounts: string[]
  accounts: LocalWechatAccount[]
  busy?: boolean
}

export interface LocalWechatSyncResult {
  ok: true
  account: string
  wxid: string
  archiveFile: string
  contacts: number
  messages: number
  databases: number
  skippedDatabases: number
  walFrames: number
  elapsedSeconds: number
  busy?: boolean
}

const prefix = '/api/wechat/local'

async function requestJson<T extends { ok: boolean }>(path: string, init?: RequestInit): Promise<T> {
  let response: Response
  try {
    response = await fetch(prefix + path, init)
  } catch {
    throw new Error('无法连接 wejourney 本机服务。请确认应用服务仍在运行。')
  }
  let payload: unknown = null
  try {
    payload = await response.json()
  } catch {
    // Report the HTTP failure below without exposing a parser exception.
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error(`本机微信服务返回了无法识别的响应（HTTP ${response.status}）。`)
  }
  const result = payload as T & { ok: boolean; error?: unknown; code?: unknown }
  if (!response.ok || result.ok !== true) {
    const error = new Error(typeof result.error === 'string' && result.error ? result.error : '本机微信操作失败。') as Error & { code?: string }
    if (typeof result.code === 'string') error.code = result.code
    throw error
  }
  return result as T
}

export function readLocalWechatStatus(): Promise<LocalWechatStatus> {
  return requestJson<LocalWechatStatus>('/status', { cache: 'no-store' })
}

export function captureLocalWechatKey(timeoutSeconds = 180): Promise<LocalWechatCaptureResult> {
  return requestJson<LocalWechatCaptureResult>('/capture', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ timeoutSeconds }),
  })
}

export function syncLocalWechat(account: string, days = 0): Promise<LocalWechatSyncResult> {
  return requestJson<LocalWechatSyncResult>('/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ account, days }),
  })
}

/** 读取后端解出的统一档案；仍经过 parseArchive 校验，保证与文件导入共用同一条归一化链路。 */
export async function readLocalWechatArchive(account: string): Promise<Archive> {
  let response: Response
  try {
    response = await fetch(prefix + '/archive?account=' + encodeURIComponent(account), { cache: 'no-store' })
  } catch {
    throw new Error('无法连接 wejourney 本机服务。')
  }
  if (!response.ok) {
    let message = `读取本机微信档案失败（HTTP ${response.status}）。`
    try {
      const payload: unknown = await response.json()
      if (payload && typeof payload === 'object' && 'error' in payload && typeof payload.error === 'string') message = payload.error
    } catch {
      // Keep the HTTP fallback message.
    }
    throw new Error(message)
  }
  const raw = await response.text()
  if (!raw.trim()) throw new Error('本机微信档案为空，请重新同步。')
  return parseArchive(raw, `${account}.json`)
}
