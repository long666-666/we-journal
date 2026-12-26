// 本机微信接入：把 tools/wechat/local_wechat.py 的能力暴露给 wejourney 前端。
// 密钥只留在 Python 进程与本机 .wejourney/wechat/ 中，任何 API 响应都不包含它。
import { spawn, spawnSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { failure, isLocalRequest, jsonBody, reply } from './modelConnection.mjs'

const prefix = '/api/wechat/local'
const projectRoot = fileURLToPath(new URL('../', import.meta.url))
const scriptPath = join(projectRoot, 'tools', 'wechat', 'local_wechat.py')
const accountPattern = /^[A-Za-z0-9_.@-]{1,128}$/
let active = null
let cachedPython

function outputsDirectory() {
  const override = process.env.WEJOURNEY_WECHAT_STATE?.trim()
  return override ? join(resolve(override), 'exports') : join(projectRoot, '.wejourney', 'wechat', 'exports')
}

function findPython() {
  if (cachedPython) return cachedPython
  const windows = process.platform === 'win32'
  const candidates = []
  const configured = process.env.WEJOURNEY_PYTHON
  if (configured) candidates.push(configured)
  if (windows) {
    const located = spawnSync('where.exe', ['python.exe'], { encoding: 'utf8', timeout: 4000, windowsHide: true })
    for (const line of (located.stdout ?? '').split(/\r?\n/)) {
      if (line && !/[\\/]WindowsApps[\\/]python\.exe$/i.test(line)) candidates.push(line)
    }
    const root = process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Programs', 'Python')
    if (root) {
      try {
        for (const name of readdirSync(root).filter(name => /^Python3\d+$/.test(name))
          .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))) {
          candidates.push(join(root, name, 'python.exe'))
        }
      } catch {
        // Python may be installed elsewhere or supplied through WEJOURNEY_PYTHON.
      }
    }
  } else {
    candidates.push('python3', 'python')
  }
  for (const command of new Set(candidates)) {
    const result = spawnSync(command, ['--version'], { encoding: 'utf8', timeout: 4000, windowsHide: true })
    const text = `${result.stdout ?? ''}${result.stderr ?? ''}`
    const match = /^Python 3\.(\d+)/m.exec(text)
    if (result.status === 0 && match && Number(match[1]) >= 9) {
      cachedPython = command
      return command
    }
  }
  return null
}

function runPython(args, { timeoutMs = 30_000, stdoutLimit = 2 * 1024 * 1024, stderrLimit = 96 * 1024 } = {}) {
  return new Promise((resolve, reject) => {
    const python = findPython()
    if (!python) {
      reject(failure(503, '找不到 Python 3.9 或更新版本。请安装 Python，或把 WEJOURNEY_PYTHON 设为解释器的完整路径。'))
      return
    }
    let child
    try {
      child = spawn(python, ['-B', scriptPath, ...args], {
        cwd: projectRoot,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' },
      })
    } catch (error) {
      reject(failure(503, `无法启动本机微信助手：${error.message}`))
      return
    }
    const out = []
    let outSize = 0
    let errTail = ''
    let oversized = false
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      child.kill()
    }, timeoutMs)
    child.stdout.on('data', chunk => {
      outSize += chunk.length
      if (outSize > stdoutLimit) {
        oversized = true
        child.kill()
        return
      }
      out.push(chunk)
    })
    child.stderr.on('data', chunk => {
      errTail = (errTail + chunk.toString('utf8')).slice(-stderrLimit)
    })
    child.on('error', error => {
      clearTimeout(timer)
      reject(failure(503, `无法启动本机微信助手：${error.message}`))
    })
    child.on('close', code => {
      clearTimeout(timer)
      if (timedOut) {
        reject(failure(504, '本机微信助手响应超时。密钥抓取请确认已在微信完成登录；数据同步请稍后重试。'))
        return
      }
      if (oversized) {
        reject(failure(502, '本机微信助手返回了过大的摘要。'))
        return
      }
      const stdout = Buffer.concat(out).toString('utf8').trim()
      let payload
      try {
        payload = JSON.parse(stdout)
      } catch {
        reject(failure(502, `本机微信助手返回了无法识别的内容（退出码 ${code}）。${errTail.trim().split(/\r?\n/).slice(-1)[0] ?? ''}`))
        return
      }
      if (payload && typeof payload === 'object' && !Array.isArray(payload)) resolve({ payload, code })
      else reject(failure(502, '本机微信助手返回的数据格式无效。'))
    })
  })
}

function httpStatus(payload) {
  switch (payload.code) {
    case 'BAD_REQUEST':
    case 'BAD_OUTPUT_PATH':
      return 400
    case 'KEY_CAPTURE_TIMEOUT':
      return 408
    case 'WECHAT_NOT_RUNNING':
    case 'KEY_REQUIRED':
    case 'ACCOUNT_REQUIRED':
    case 'ACCOUNT_NOT_FOUND':
      return 409
    case 'KEY_VALIDATION_FAILED':
    case 'WX_KEY_UNSUPPORTED':
    case 'NO_WECHAT_ACCOUNTS':
    case 'NO_LOCAL_MESSAGES':
    case 'SNAPSHOT_FAILED':
    case 'EXPORT_FAILED':
      return 422
    case 'UNSUPPORTED_PLATFORM':
    case 'WX_KEY_UNAVAILABLE':
    case 'PYTHON_DEPENDENCY_MISSING':
    case 'DECRYPT_FAILED':
      return 503
    default:
      return 502
  }
}

function filenameFor(account) {
  const safe = account.replace(/[^A-Za-z0-9_.-]+/g, '_').replace(/^[._-]+|[._-]+$/g, '').slice(0, 160)
  return (safe || 'account') + '.json'
}

function bodyError(kind) {
  if (kind === 'capture') {
    return {
      contentType: '请以 JSON 发送抓取参数。',
      limit: '抓取参数过长。',
      json: '抓取参数的 JSON 格式无效。',
    }
  }
  return {
    contentType: '请以 JSON 发送同步参数。',
    limit: '同步参数过长。',
    json: '同步参数的 JSON 格式无效。',
  }
}

export async function wechatSourceMiddleware(req, res, next) {
  const pathname = (req.url ?? '/').split('?')[0]
  if (pathname !== prefix && !pathname.startsWith(prefix + '/')) return next()
  if (!isLocalRequest(req)) return reply(res, 403, { ok: false, error: '请在本机打开 wejourney 后使用本机微信接入。' })

  try {
    if (pathname === prefix + '/status') {
      if (req.method !== 'GET') {
        res.setHeader('allow', 'GET')
        return reply(res, 405, { ok: false, error: '此接口支持 GET。' })
      }
      const { payload } = await runPython(['status'], { timeoutMs: 20_000 })
      return reply(res, payload.ok ? 200 : httpStatus(payload), { ...payload, busy: Boolean(active) })
    }

    if (pathname === prefix + '/archive') {
      if (req.method !== 'GET') {
        res.setHeader('allow', 'GET')
        return reply(res, 405, { ok: false, error: '此接口支持 GET。' })
      }
      const account = new URL(req.url, 'http://127.0.0.1').searchParams.get('account') ?? ''
      if (!accountPattern.test(account)) return reply(res, 400, { ok: false, error: '账号参数无效。' })
      let raw
      try {
        raw = await readFile(join(outputsDirectory(), filenameFor(account)), 'utf8')
      } catch (error) {
        if (error.code === 'ENOENT') return reply(res, 404, { ok: false, code: 'ARCHIVE_NOT_FOUND', error: '还没有导出过这个账号的聊天记录。' })
        throw error
      }
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
      return res.end(raw)
    }

    if (pathname === prefix + '/capture' || pathname === prefix + '/sync') {
      const capture = pathname.endsWith('/capture')
      if (req.method !== 'POST') {
        res.setHeader('allow', 'POST')
        return reply(res, 405, { ok: false, error: '此接口支持 POST。' })
      }
      const input = await jsonBody(req, 4096, bodyError(capture ? 'capture' : 'sync'))
      if (!input || typeof input !== 'object' || Array.isArray(input)) throw failure(400, '请求参数格式无效。')
      if (active) return reply(res, 409, { ok: false, code: 'BUSY', error: '已有本机微信任务在进行，请等它完成后再试。' })

      if (capture) {
        const timeoutSeconds = input.timeoutSeconds === undefined ? 180 : Number(input.timeoutSeconds)
        if (!Number.isInteger(timeoutSeconds) || timeoutSeconds < 15 || timeoutSeconds > 600) {
          throw failure(400, 'timeoutSeconds 必须是 15 到 600 之间的整数。')
        }
        active = 'capture'
        try {
          const { payload } = await runPython(['capture', '--timeout', String(timeoutSeconds)], { timeoutMs: (timeoutSeconds + 25) * 1000 })
          return reply(res, payload.ok ? 200 : httpStatus(payload), { ...payload, busy: false })
        } finally {
          active = null
        }
      }

      const account = typeof input.account === 'string' ? input.account.trim() : ''
      if (account && !accountPattern.test(account)) throw failure(400, 'account 参数无效。')
      const days = input.days === undefined ? 0 : Number(input.days)
      if (!Number.isInteger(days) || days < 0 || days > 36500) throw failure(400, 'days 必须是 0 到 36500 之间的整数。')
      const args = ['sync']
      if (account) args.push('--account', account)
      if (days) args.push('--days', String(days))
      active = 'sync'
      try {
        const { payload } = await runPython(args, { timeoutMs: 30 * 60 * 1000 })
        return reply(res, payload.ok ? 200 : httpStatus(payload), { ...payload, busy: false })
      } finally {
        active = null
      }
    }

    return reply(res, 404, { ok: false, error: '未知的本机微信接口。' })
  } catch (error) {
    const status = Number.isInteger(error.status) ? error.status : 500
    return reply(res, status, { ok: false, code: error.code ?? 'LOCAL_API_ERROR', error: error.status ? error.message : `本机微信助手异常：${error.message}` })
  }
}
