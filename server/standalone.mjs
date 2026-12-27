// Standalone local server for the packaged Windows app.
// Serves the built frontend from ./dist and mounts the same API middlewares as vite.config.mjs.
// Uses only Node built-ins; no npm packages are required at runtime.
import http from 'node:http'
import { createReadStream, existsSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { extname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawn } from 'node:child_process'

import { journalModelMiddleware } from './journalModel.mjs'
import { journalJobsMiddleware, startJournalJobs } from './journalJobs.mjs'
import { modelSettingsMiddleware } from './modelConnection.mjs'
import { topicKeywordsMiddleware } from './topicKeywords.mjs'
import { imageModelMiddleware } from './imageModel.mjs'
import { storyVisualJobsMiddleware, startStoryVisualJobs } from './storyVisualJobs.mjs'
import { generationSettingsMiddleware } from './generationSettings.mjs'
import { researchModelMiddleware } from './researchModel.mjs'
import { researchLiteratureMiddleware } from './researchLiterature.mjs'
import { portraitModelMiddleware } from './portraitModel.mjs'
import { wechatSourceMiddleware } from './wechatSource.mjs'
import { projectUpdateMiddleware } from './projectUpdate.mjs'
import { annualReportMiddleware } from './annualReport.mjs'

const appRoot = fileURLToPath(new URL('../', import.meta.url))
const distRoot = resolve(appRoot, 'dist')
const host = '127.0.0.1'
const args = new Set(process.argv.slice(2))
const autoOpen = !args.has('--no-open') && process.env.WEJOURNEY_NO_OPEN !== '1'
const preferredPort = Number(process.env.WEJOURNEY_PORT || 4173)

// In the portable bundle Python lives next to app/, not on the user's PATH.
const bundledPython = resolve(appRoot, '..', 'runtime', 'python', 'python.exe')
if (!process.env.WEJOURNEY_PYTHON && existsSync(bundledPython)) process.env.WEJOURNEY_PYTHON = bundledPython
if (!process.env.PYTHONUTF8) process.env.PYTHONUTF8 = '1'
if (!process.env.PYTHONDONTWRITEBYTECODE) process.env.PYTHONDONTWRITEBYTECODE = '1'

startJournalJobs()
startStoryVisualJobs()

const mimeTypes = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.mjs', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.svg', 'image/svg+xml'],
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'],
  ['.gif', 'image/gif'],
  ['.ico', 'image/x-icon'],
  ['.woff', 'font/woff'],
  ['.woff2', 'font/woff2'],
  ['.ttf', 'font/ttf'],
  ['.otf', 'font/otf'],
  ['.mp3', 'audio/mpeg'],
  ['.wav', 'audio/wav'],
  ['.mp4', 'video/mp4'],
  ['.txt', 'text/plain; charset=utf-8'],
])

function sendJson(res, status, value) {
  if (res.writableEnded) return
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(JSON.stringify(value))
}

async function serveStatic(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { allow: 'GET, HEAD' })
    return res.end()
  }
  let pathname
  try {
    pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://127.0.0.1').pathname)
  } catch {
    res.writeHead(400)
    return res.end('Bad request')
  }
  if (pathname.includes('\0')) {
    res.writeHead(400)
    return res.end('Bad request')
  }
  const relative = pathname.replace(/^\/+/, '')
  let file = resolve(distRoot, relative || 'index.html')
  if (file !== distRoot && !file.startsWith(distRoot + sep)) {
    res.writeHead(403)
    return res.end('Forbidden')
  }
  let info
  try {
    info = await stat(file)
    if (info.isDirectory()) {
      file = join(file, 'index.html')
      info = await stat(file)
    }
  } catch {
    // App uses hash routing; unknown non-asset paths can safely fall back to index.html.
    if (extname(relative)) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
      return res.end('Not found')
    }
    file = join(distRoot, 'index.html')
    try {
      info = await stat(file)
    } catch {
      res.writeHead(503, { 'content-type': 'text/plain; charset=utf-8' })
      return res.end('Frontend build is missing (dist/index.html).')
    }
  }
  const extension = extname(file).toLowerCase()
  const isHtml = extension === '.html'
  res.writeHead(200, {
    'content-type': mimeTypes.get(extension) ?? 'application/octet-stream',
    'content-length': info.size,
    'cache-control': isHtml ? 'no-cache' : 'public, max-age=31536000, immutable',
    'last-modified': info.mtime.toUTCString(),
    'x-content-type-options': 'nosniff',
  })
  if (req.method === 'HEAD') return res.end()
  createReadStream(file).on('error', () => res.destroy()).pipe(res)
}

const middlewares = [
  modelSettingsMiddleware,
  projectUpdateMiddleware,
  generationSettingsMiddleware,
  researchModelMiddleware,
  annualReportMiddleware,
  researchLiteratureMiddleware,
  portraitModelMiddleware,
  journalJobsMiddleware,
  storyVisualJobsMiddleware,
  journalModelMiddleware,
  topicKeywordsMiddleware,
  imageModelMiddleware,
  wechatSourceMiddleware,
]

function handler(req, res) {
  const pathname = (req.url ?? '/').split('?')[0]
  if (pathname === '/api/health') return sendJson(res, 200, { ok: true, app: 'wejourney' })
  let index = 0
  const next = error => {
    if (error) {
      console.error('[wejourney] request failed:', error)
      if (!res.headersSent) sendJson(res, Number.isInteger(error.status) ? error.status : 500, { error: error.message || '本机服务处理请求失败。' })
      else if (!res.writableEnded) res.end()
      return
    }
    const middleware = middlewares[index++]
    if (!middleware) {
      if (pathname.startsWith('/api/')) return sendJson(res, 404, { error: '当前服务没有这个 API 接口。' })
      void serveStatic(req, res).catch(next)
      return
    }
    try {
      const result = middleware(req, res, next)
      if (result && typeof result.catch === 'function') result.catch(next)
    } catch (failure) {
      next(failure)
    }
  }
  next()
}

async function listen(port) {
  return new Promise((resolveListen, reject) => {
    const server = http.createServer(handler)
    server.once('error', reject)
    server.listen(port, host, () => {
      server.off('error', reject)
      resolveListen(server)
    })
  })
}

function openBrowser(url) {
  try {
    if (process.platform === 'win32') {
      spawn('explorer.exe', [url], { detached: true, stdio: 'ignore', windowsHide: true }).unref()
    } else if (process.platform === 'darwin') {
      spawn('open', [url], { detached: true, stdio: 'ignore' }).unref()
    } else {
      spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref()
    }
  } catch (error) {
    console.error('[wejourney] 无法自动打开浏览器，请手动访问上方地址：', error.message)
  }
}

let attempts = 0
let server
let selectedPort = Number.isInteger(preferredPort) && preferredPort > 0 ? preferredPort : 4173
while (attempts < 25) {
  try {
    server = await listen(selectedPort)
    break
  } catch (error) {
    if (error?.code === 'EADDRINUSE') {
      selectedPort += 1
      attempts += 1
      continue
    }
    console.error('[wejourney] 启动失败：', error)
    process.exit(1)
  }
}
if (!server) {
  console.error('[wejourney] 找不到可用端口（已尝试 4173 之后的 25 个端口）。')
  process.exit(1)
}

const url = `http://${host}:${selectedPort}`
console.log('')
console.log('  wejourney · 命运日记 已启动')
console.log(`  请在浏览器打开：${url}`)
console.log('  这是本机离线服务，不会上传聊天档案；关闭此窗口或按 Ctrl+C 即可停止。')
console.log('')
if (autoOpen) setTimeout(() => openBrowser(url), 250)

const shutdown = () => {
  server.close(() => process.exit(0))
  setTimeout(() => process.exit(0), 1500).unref()
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
