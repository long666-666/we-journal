import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const settingsDirectory = fileURLToPath(new URL('../.wejourney/', import.meta.url))
const settingsFile = fileURLToPath(new URL('../.wejourney/model-settings.json', import.meta.url))
const settingsBodyLimit = 12_000
const settingsPath = '/api/settings/model'
const testPath = settingsPath + '/test'
const loopback = new Set(['localhost', '127.0.0.1', '[::1]'])
let pendingWrite = Promise.resolve()

export function failure(status, message, code) {
  return Object.assign(new Error(message), code ? { status, code } : { status })
}

export function isLocalRequest(req) {
  const host = req.headers.host ?? ''
  const origin = req.headers.origin
  return /^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(host) &&
    (!origin || origin === `http://${host}` || origin === `https://${host}`)
}

export function reply(res, status, value) {
  if (res.destroyed || res.writableEnded) return
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(JSON.stringify(value))
}

export async function jsonBody(req, limit, messages) {
  if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw failure(415, messages.contentType)
  }
  if (Number(req.headers['content-length']) > limit) {
    req.resume()
    throw failure(413, messages.limit)
  }
  const buffers = []
  let size = 0
  for await (const buffer of req.iterator({ destroyOnReturn: false })) {
    size += buffer.length
    if (size > limit) {
      req.resume()
      throw failure(413, messages.limit)
    }
    buffers.push(buffer)
  }
  try {
    return JSON.parse(Buffer.concat(buffers).toString('utf8'))
  } catch {
    throw failure(400, messages.json)
  }
}

/**
 * HTTP is acceptable for loopback, LAN, link-local and private IPv6 model servers.
 * Public internet endpoints still need HTTPS so API keys are not sent in clear text.
 */
export function isPrivateModelHost(hostname) {
  const host = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '')
  if (!host || host === 'localhost' || host === '::1') return true
  if (!host.includes('.') && !host.includes(':')) return true
  if (/\.(?:local|lan|internal|home\.arpa)$/.test(host)) return true
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host)
  if (v4 && v4.slice(1).every(part => Number(part) <= 255)) {
    const [a, b] = [Number(v4[1]), Number(v4[2])]
    return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) || (a === 169 && b === 254)
  }
  if (host.includes(':')) return /^(?:f[cd][0-9a-f]{2}:|fe[89ab][0-9a-f]:)/.test(host)
  return false
}

function endpointOf(input, fromEnv = false) {
  if (typeof input !== 'string' || input.length > 500) return null
  try {
    const url = new URL(input.trim())
    const insecureAllowed = fromEnv || isPrivateModelHost(url.hostname)
    if ((url.protocol !== 'https:' && !(insecureAllowed && url.protocol === 'http:')) ||
      url.username || url.password || url.hash) return null
    const path = url.pathname.replace(/\/+$/, '')
    url.pathname = !path ? '/v1/chat/completions' :
      /\/v\d+(?:beta\d*)?$/i.test(path) ? path + '/chat/completions' : path
    return url.href
  } catch {
    return null
  }
}

function modelOf(value) {
  return typeof value === 'string' && !/[\u0000-\u001f\u007f]/.test(value) && value.trim().length <= 200
    ? value.trim() : ''
}

function keyOf(value) {
  if (typeof value !== 'string') return null
  const key = value.trim()
  return key.length <= 4096 && /^[\x21-\x7e]*$/.test(key) ? key : null
}

export async function readModelSettings() {
  let raw
  try {
    raw = await readFile(settingsFile, 'utf8')
  } catch (error) {
    if (error.code !== 'ENOENT') throw failure(500, '无法读取本机保存的模型设置。')
    const endpoint = endpointOf(process.env.WEJOURNEY_MODEL_URL, true)
    const model = modelOf(process.env.WEJOURNEY_MODEL_NAME)
    return endpoint && model ? { endpoint, model, key: keyOf(process.env.WEJOURNEY_MODEL_KEY) || '' } : null
  }
  try {
    const config = JSON.parse(raw)
    const endpoint = endpointOf(config?.endpoint)
    const model = modelOf(config?.model)
    const key = keyOf(config?.key ?? '')
    if (!endpoint || !model || key === null) throw new Error()
    return { endpoint, model, key }
  } catch {
    throw failure(500, '无法读取本机保存的模型设置。')
  }
}

function publicSettings(config) {
  return {
    endpoint: config?.endpoint ?? '',
    model: config?.model ?? '',
    hasKey: Boolean(config?.key),
    configured: Boolean(config),
  }
}

function inputSettings(input, previous) {
  const endpoint = endpointOf(input?.endpoint)
    if (!endpoint) throw failure(400, '请输入有效的接口地址。公网请使用 HTTPS；本机、局域网和私有地址可使用 HTTP。API 密钥请填写在密钥栏。')
  const model = modelOf(input?.model)
  if (!model) throw failure(400, '请输入有效的模型名称。')
  const key = input.apiKey === undefined ? '' : keyOf(input.apiKey)
  if (key === null) throw failure(400, 'API 密钥格式无效。')
  if (input.clearKey !== undefined && typeof input.clearKey !== 'boolean') {
    throw failure(400, '清除密钥设置无效。')
  }
  if (key && input.clearKey) throw failure(400, '请分别保存新密钥或清除旧密钥。')
  return { endpoint, model, key: input.clearKey ? '' : key || (previous?.endpoint === endpoint ? previous.key : '') }
}

async function writeSettings(settings) {
  const temporary = settingsFile + '.' + randomUUID() + '.tmp'
  try {
    await mkdir(settingsDirectory, { recursive: true, mode: 0o700 })
    await writeFile(temporary, JSON.stringify(settings) + '\n', { mode: 0o600, flag: 'wx' })
    await rename(temporary, settingsFile)
  } catch {
    throw failure(500, '无法保存模型设置。请检查项目目录的写入权限。')
  } finally {
    await rm(temporary, { force: true }).catch(() => {})
  }
}

function saveSettings(input) {
  const write = pendingWrite.then(async () => {
    const settings = inputSettings(input, await readModelSettings())
    await writeSettings(settings)
    return settings
  })
  pendingWrite = write.catch(() => {})
  return write
}

export function requestModel(settings, messages, signal, timeout) {
  const headers = { 'content-type': 'application/json' }
  if (settings.key) headers.authorization = 'Bearer ' + settings.key
  return fetch(settings.endpoint, {
    method: 'POST', headers, redirect: 'error',
    signal: AbortSignal.any([signal, AbortSignal.timeout(timeout)]),
    body: JSON.stringify({ model: settings.model, messages }),
  })
}

async function testConnection(settings, signal) {
  try {
    const response = await requestModel(settings, [{ role: 'user', content: 'Reply with OK.' }], signal, 18_000)
    if (!response.ok) {
      await response.body?.cancel()
      if (response.status === 401 || response.status === 403) throw failure(502, '模型服务拒绝了请求，请检查 API 密钥和访问权限。')
      if (response.status === 404) throw failure(502, '找不到模型接口，请检查接口地址和模型名称。')
      if (response.status === 429) throw failure(502, '模型服务请求过多，请检查配额或稍后重试。')
      throw failure(502, '模型服务未能完成测试，请检查接口地址和模型名称。')
    }
    const output = await response.json()
    if (!output?.choices?.[0]?.message?.content?.trim?.()) throw failure(502, '接口返回的格式不符合 Chat Completions。')
  } catch (error) {
    if (error.name === 'TimeoutError') throw failure(504, '连接测试超时，请检查模型服务。')
    if (error.status) throw error
    if (error instanceof SyntaxError) throw failure(502, '接口返回的格式不符合 Chat Completions。')
    throw failure(502, '无法连接模型服务，请检查接口地址和网络。')
  }
}

export async function modelSettingsMiddleware(req, res, next) {
  const path = req.url?.split('?')[0]
  if (path !== settingsPath && path !== testPath) return next()
  if (!isLocalRequest(req)) return reply(res, 403, { error: '请在本机打开应用后修改模型设置。' })
  const allowed = path === testPath ? ['POST'] : ['GET', 'PUT']
  if (!allowed.includes(req.method)) {
    res.setHeader('allow', allowed.join(', '))
    return reply(res, 405, { error: '此接口不支持此请求方法。' })
  }

  try {
    if (req.method === 'GET') return reply(res, 200, publicSettings(await readModelSettings()))
    const input = await jsonBody(req, settingsBodyLimit, {
      contentType: '请发送 JSON 模型设置。',
      limit: '模型设置内容过长。',
      json: '模型设置的 JSON 格式无效。',
    })
    if (req.method === 'PUT') return reply(res, 200, publicSettings(await saveSettings(input)))
    const settings = inputSettings(input, await readModelSettings())
    const interrupted = new AbortController()
    res.once('close', () => interrupted.abort())
    await testConnection(settings, interrupted.signal)
    return reply(res, 200, { ok: true })
  } catch (error) {
    const status = Number.isInteger(error.status) ? error.status : 500
    return reply(res, status, { error: error.status ? error.message : '处理模型设置时发生错误。' })
  }
}
