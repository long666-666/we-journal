// Same-origin update check for the About page. The browser never needs to call GitHub directly:
// try the Releases API first (includes asset download URLs), then fall back to the public Atom feed.
import { failure, isLocalRequest, reply } from './modelConnection.mjs'

const repository = 'long666-666/we-journal'
const updatePath = '/api/project/update'
const requestTimeout = 6_500

function releaseFromApi(payload) {
  if (!payload || typeof payload !== 'object' || typeof payload.tag_name !== 'string' || typeof payload.html_url !== 'string') {
    throw new Error('GitHub API returned an unexpected release payload')
  }
  const version = payload.tag_name.trim().replace(/^v/i, '')
  if (!version) throw new Error('Release tag is empty')
  let downloadUrl
  let downloadName
  if (Array.isArray(payload.assets)) {
    for (const asset of payload.assets) {
      if (!asset || typeof asset.name !== 'string' || typeof asset.browser_download_url !== 'string') continue
      if (!/-portable\.zip$/i.test(asset.name) || !asset.browser_download_url.startsWith('https://')) continue
      downloadName = asset.name
      downloadUrl = asset.browser_download_url
      break
    }
  }
  return {
    version,
    tag: payload.tag_name.trim(),
    title: typeof payload.name === 'string' && payload.name.trim() ? payload.name.trim() : `WeJourney ${version}`,
    url: payload.html_url,
    publishedAt: typeof payload.published_at === 'string' ? payload.published_at : undefined,
    downloadName,
    downloadUrl,
  }
}

function decodeXml(value) {
  return value.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (whole, entity) => {
    const lower = String(entity).toLowerCase()
    if (lower === 'amp') return '&'
    if (lower === 'lt') return '<'
    if (lower === 'gt') return '>'
    if (lower === 'quot') return '"'
    if (lower === 'apos') return "'"
    const numeric = lower.startsWith('#x') ? Number.parseInt(lower.slice(2), 16) : Number.parseInt(lower.slice(1), 10)
    return Number.isFinite(numeric) && numeric > 0 && numeric <= 0x10ffff ? String.fromCodePoint(numeric) : whole
  })
}

/** Parse the newest entry of github.com/<repo>/releases.atom. Exported for API tests. */
export function parseReleaseAtom(xml) {
  if (typeof xml !== 'string') return null
  const entry = /<entry\b[^>]*>([\s\S]*?)<\/entry>/i.exec(xml)?.[1]
  if (!entry) return null
  const href = /<link\b[^>]*\bhref="([^"]+)"/i.exec(entry)?.[1]
  if (!href || !/^https:\/\/github\.com\/[^/]+\/[^/]+\/releases\/tag\//i.test(href)) return null
  let tag = ''
  try { tag = decodeURIComponent(href.split('/').pop() || '') } catch { tag = href.split('/').pop() || '' }
  const version = tag.replace(/^v/i, '').trim()
  if (!version) return null
  const rawTitle = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(entry)?.[1]?.trim() || ''
  const title = rawTitle ? decodeXml(rawTitle).replace(/\s+/g, ' ').trim() : `WeJourney ${version}`
  const updated = /<updated>([^<]+)<\/updated>/i.exec(entry)?.[1]?.trim()
  return { version, tag, title: title || `WeJourney ${version}`, url: href, publishedAt: updated || undefined }
}

async function fetchWithTimeout(url, headers = {}) {
  return fetch(url, {
    headers: { 'User-Agent': 'WeJourney-Update-Check', ...headers },
    signal: AbortSignal.timeout(requestTimeout),
    redirect: 'follow',
  })
}

async function latestRelease() {
  let apiUnavailable = false
  try {
    const response = await fetchWithTimeout(`https://api.github.com/repos/${repository}/releases/latest`, { Accept: 'application/vnd.github+json' })
    if (response.ok) return { source: 'github-api', release: releaseFromApi(await response.json()) }
    if (response.status === 404) return { source: 'github-api', release: null }
    await response.body?.cancel()
    apiUnavailable = true
  } catch {
    apiUnavailable = true
  }

  // Unauthenticated API calls are rate-limited per IP. The web Atom feed is not, and exposes
  // the same newest-release tag/title/link. Download button is omitted when only this fallback works.
  try {
    const response = await fetchWithTimeout(`https://github.com/${repository}/releases.atom`, { Accept: 'application/atom+xml, application/xml;q=0.9, text/xml;q=0.8' })
    if (response.ok) {
      const release = parseReleaseAtom(await response.text())
      if (!apiUnavailable || release) return { source: 'github-atom', release }
    } else if (response.status === 404) {
      return { source: 'github-atom', release: null }
    }
    await response.body?.cancel()
  } catch {
    // Report one concise error below after both channels are exhausted.
  }
  throw failure(502, '暂时无法连接 GitHub 检查更新，请稍后重试或直接打开发布页面。')
}

export async function projectUpdateMiddleware(req, res, next) {
  if (req.url?.split('?')[0] !== updatePath) return next()
  if (!isLocalRequest(req)) return reply(res, 403, { ok: false, error: '请在本机打开应用后检查更新。' })
  if (req.method !== 'GET') {
    res.setHeader('allow', 'GET')
    return reply(res, 405, { ok: false, error: '此接口支持 GET。' })
  }
  try {
    const result = await latestRelease()
    return reply(res, 200, { ok: true, ...result })
  } catch (error) {
    return reply(res, Number.isInteger(error.status) ? error.status : 502, { ok: false, error: error.status ? error.message : '暂时无法连接 GitHub 检查更新，请稍后重试或直接打开发布页面。' })
  }
}
