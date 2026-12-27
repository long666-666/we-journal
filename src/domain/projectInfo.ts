/** Project identity and GitHub release metadata shown in Settings → About. */
export const PROJECT_INFO = {
  name: 'WeJourney',
  title: 'WeJourney · 命运日记',
  version: typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '0.2.0',
  repository: 'https://github.com/long666-666/we-journal',
  releases: 'https://github.com/long666-666/we-journal/releases',
  issues: 'https://github.com/long666-666/we-journal/issues',
} as const

export interface LatestRelease {
  version: string
  tag?: string
  title: string
  url: string
  publishedAt?: string
  downloadUrl?: string
  downloadName?: string
}

export type VersionRelation = 'newer' | 'current' | 'ahead' | 'unknown'

function versionParts(value: string): [number, number, number] | null {
  const match = /^v?(\d+)\.(\d+)\.(\d+)/i.exec(value.trim())
  if (!match) return null
  const parts = [Number(match[1]), Number(match[2]), Number(match[3])] as const
  return parts.every(Number.isSafeInteger) ? [...parts] as [number, number, number] : null
}

/** Compare numeric semver cores. Returns 1 when latest is newer, -1 when current is newer. */
export function compareProjectVersions(current: string, latest: string): VersionRelation {
  const a = versionParts(current)
  const b = versionParts(latest)
  if (!a || !b) return 'unknown'
  for (let index = 0; index < 3; index++) {
    if (b[index] > a[index]) return 'newer'
    if (b[index] < a[index]) return 'ahead'
  }
  return 'current'
}

function isWebUrl(value: unknown, host?: string): value is string {
  if (typeof value !== 'string') return false
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && (!host || url.hostname === host)
  } catch {
    return false
  }
}

function readRelease(value: unknown): LatestRelease | null {
  if (value === null) return null
  if (!value || typeof value !== 'object') throw new Error('本机服务返回的版本信息格式无效。')
  const item = value as Record<string, unknown>
  if (typeof item.version !== 'string' || !item.version.trim() || !isWebUrl(item.url, 'github.com')) {
    throw new Error('本机服务返回的版本信息不完整。')
  }
  const downloadUrl = isWebUrl(item.downloadUrl, 'github.com') ? item.downloadUrl : undefined
  return {
    version: item.version.trim().replace(/^v/i, ''),
    tag: typeof item.tag === 'string' ? item.tag : undefined,
    title: typeof item.title === 'string' && item.title.trim() ? item.title.trim() : `WeJourney ${item.version}`,
    url: item.url,
    publishedAt: typeof item.publishedAt === 'string' ? item.publishedAt : undefined,
    downloadUrl,
    downloadName: typeof item.downloadName === 'string' ? item.downloadName : undefined,
  }
}

/**
 * Ask this app's local service for the latest GitHub release. The server checks the GitHub
 * Releases API first and falls back to the public Atom feed when the API is rate-limited.
 */
export async function fetchLatestRelease(signal?: AbortSignal): Promise<LatestRelease | null> {
  let response: Response
  try {
    response = await fetch('/api/project/update', {
      headers: { Accept: 'application/json' },
      cache: 'no-store',
      signal,
    })
  } catch (error) {
    if (error instanceof DOMException && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
      throw new Error('检查更新超时，请稍后再试，或直接打开发布页面。')
    }
    throw new Error('无法连接本机服务检查更新，请确认服务仍在运行。')
  }
  let payload: unknown
  try {
    payload = await response.json()
  } catch {
    throw new Error('本机服务返回的更新信息无法解析。')
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('本机服务返回的更新信息格式无效。')
  const result = payload as Record<string, unknown>
  if (!response.ok || result.ok !== true) {
    throw new Error(typeof result.error === 'string' && result.error ? result.error : '暂时无法检查更新，请稍后重试。')
  }
  return readRelease(result.release)
}
