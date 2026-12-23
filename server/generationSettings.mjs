import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { failure, isLocalRequest, jsonBody, reply } from './modelConnection.mjs'

const settingsPath = '/api/settings/generation'
const settingsDirectory = fileURLToPath(new URL('../.wejourney/', import.meta.url))
const settingsFile = fileURLToPath(new URL('../.wejourney/generation-settings.json', import.meta.url))
const defaults = { maxMessages: 12_000, maxWindows: 32, maxEvents: 24, imageConcurrency: 3 }
const bounds = {
  maxMessages: { min: 1, max: 50_000 },
  maxWindows: { min: 1, max: 128 },
  maxEvents: { min: 1, max: 60 },
  imageConcurrency: { min: 1, max: 6 },
}
const labels = { maxMessages: '消息条数上限', maxWindows: '文本窗口数上限', maxEvents: '选材事件数上限', imageConcurrency: '配图并发数' }
let pending = Promise.resolve()

function parseLimits(input) {
  const limits = {}
  for (const [key, { min, max }] of Object.entries(bounds)) {
    const value = key === 'imageConcurrency' && input?.[key] === undefined ? defaults[key] : input?.[key]
    if (!Number.isSafeInteger(value) || value < min || value > max) {
      throw failure(400, `${labels[key]}必须是 ${min} 至 ${max} 之间的整数。`)
    }
    limits[key] = value
  }
  return limits
}

export async function readGenerationLimits() {
  try {
    return parseLimits(JSON.parse(await readFile(settingsFile, 'utf8')))
  } catch (error) {
    if (error.code === 'ENOENT') return { ...defaults }
    throw failure(500, '读取生成上限失败，请在设置中重新保存上限。')
  }
}

async function save(limits) {
  const temporary = settingsFile + '.' + randomUUID() + '.tmp'
  try {
    await mkdir(settingsDirectory, { recursive: true, mode: 0o700 })
    await writeFile(temporary, JSON.stringify(limits) + '\n', { mode: 0o600, flag: 'wx' })
    await rename(temporary, settingsFile)
    return limits
  } catch {
    throw failure(500, '保存生成上限失败，请检查项目目录的写入权限。')
  } finally {
    await rm(temporary, { force: true }).catch(() => {})
  }
}

export async function generationSettingsMiddleware(req, res, next) {
  if (req.url?.split('?')[0] !== settingsPath) return next()
  if (!isLocalRequest(req)) return reply(res, 403, { error: '请在本机打开应用后调整生成上限。' })
  if (req.method !== 'GET' && req.method !== 'PUT') {
    res.setHeader('allow', 'GET, PUT')
    return reply(res, 405, { error: '此接口支持 GET 与 PUT。' })
  }
  try {
    let limits
    if (req.method === 'GET') limits = await readGenerationLimits()
    else {
      const input = await jsonBody(req, 4096, {
        contentType: '请发送 JSON 生成上限。',
        limit: '生成上限设置内容过长。',
        json: '生成上限设置的 JSON 格式无效。',
      })
      const write = pending.then(() => save(parseLimits(input)))
      pending = write.catch(() => {})
      limits = await write
    }
    return reply(res, 200, { limits, defaults, bounds })
  } catch (error) {
    return reply(res, Number.isInteger(error.status) ? error.status : 500,
      { error: error.status ? error.message : '处理生成上限时发生错误。' })
  }
}
