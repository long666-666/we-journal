import { spawnSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const [action, ...args] = process.argv.slice(2)
const scripts = {
  export: 'export.py', probe: 'export.py', selftest: 'selftest.py',
  status: 'local_wechat.py', capture: 'local_wechat.py', sync: 'local_wechat.py',
}
if (!Object.hasOwn(scripts, action)) {
  console.error('请选择 wechat:export、wechat:probe、wechat:selftest、wechat:status、wechat:capture 或 wechat:sync。')
  process.exit(2)
}

const configured = process.env.WEJOURNEY_PYTHON
const windows = process.platform === 'win32'
const installed = windows ? spawnSync('where.exe', ['python.exe'], { encoding: 'utf8' }).stdout : ''
const pythonRoot = process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Programs', 'Python')
let userInstallations = []
if (windows && pythonRoot && !configured) {
  try {
    userInstallations = readdirSync(pythonRoot).filter(name => /^Python3\d+$/.test(name))
      .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))
      .map(name => join(pythonRoot, name, 'python.exe'))
  } catch {
    // Python may be installed system-wide or supplied explicitly.
  }
}
const candidates = configured ? [configured] : windows
  ? [...(installed ?? '').split(/\r?\n/).filter(path => path && !/[\\/]WindowsApps[\\/]python\.exe$/i.test(path)), ...userInstallations]
  : ['python3', 'python']
const python = candidates.find(command => {
  const version = spawnSync(command, ['--version'], { encoding: 'utf8', timeout: 4000 })
  const match = version.stdout?.match(/^Python 3\.(\d+)/)
  return version.status === 0 && match && Number(match[1]) >= 9
})

if (!python) {
  console.error('找不到 Python 3.9 或更新版本。可以将 WEJOURNEY_PYTHON 设为 Python 解释器的完整路径。')
  process.exit(2)
}

const script = fileURLToPath(new URL(scripts[action], import.meta.url))
const localCommand = ['status', 'capture', 'sync'].includes(action)
const forwarding = localCommand ? [action] : action === 'probe' ? ['--probe'] : []
const result = spawnSync(python, ['-B', script, ...forwarding, ...args], {
  stdio: 'inherit',
  env: { ...process.env, PYTHONIOENCODING: process.env.PYTHONIOENCODING || 'utf-8' },
})
if (result.error) console.error(result.error.message)
process.exitCode = result.status ?? 1
