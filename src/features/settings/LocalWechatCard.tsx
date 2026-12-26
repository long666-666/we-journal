import { useCallback, useEffect, useState } from 'react'
import type { Archive } from '../../domain/types'
import {
  captureLocalWechatKey,
  readLocalWechatArchive,
  readLocalWechatStatus,
  syncLocalWechat,
  type LocalWechatStatus,
} from '../../domain/wechatSource'
import './local-wechat.css'

interface LocalWechatCardProps {
  onArchive: (archive: Archive) => Promise<number>
  busy?: boolean
}

type Feedback = { kind: 'success' | 'error' | 'working'; text: string }

function messageOf(error: unknown) {
  return error instanceof Error && error.message ? error.message : '本机微信操作失败。'
}

export default function LocalWechatCard({ onArchive, busy = false }: LocalWechatCardProps) {
  const [status, setStatus] = useState<LocalWechatStatus | null>(null)
  const [selected, setSelected] = useState('')
  const [loading, setLoading] = useState(true)
  const [operation, setOperation] = useState<'capture' | 'sync' | null>(null)
  const [feedback, setFeedback] = useState<Feedback | null>(null)

  const loadStatus = useCallback(async (preferred?: string) => {
    setLoading(true)
    try {
      const next = await readLocalWechatStatus()
      setStatus(next)
      setSelected(current => {
        const wanted = preferred ?? current
        if (next.accounts.some(account => account.id === wanted)) return wanted
        return next.accounts.find(account => account.hasKey)?.id ?? next.accounts[0]?.id ?? ''
      })
      return next
    } catch (error) {
      setFeedback({ kind: 'error', text: messageOf(error) })
      return null
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void loadStatus() }, [loadStatus])

  const account = status?.accounts.find(item => item.id === selected)
  const disabled = busy || loading || operation !== null || Boolean(status?.busy)
  const canCapture = Boolean(status?.supported && status.wechat.running && status.accounts.length)
  const canSync = Boolean(account?.hasKey)
  const badge = loading && !status ? '检测中' : !status ? '服务不可用'
    : !status.supported ? '仅支持 Windows'
      : !status.accounts.length ? '未找到账号'
        : status.accounts.some(item => item.hasKey) ? '密钥已保存'
          : status.wechat.running ? '可提取密钥' : '等待微信登录'

  async function captureKey() {
    if (disabled || !canCapture) return
    setOperation('capture')
    setFeedback({ kind: 'working', text: '正在从已登录的微信进程只读提取主密钥并通过数据库校验；不会注入或修改微信。' })
    try {
      const result = await captureLocalWechatKey(180)
      const next = await loadStatus(result.matchedAccounts[0])
      const matched = result.matchedAccounts[0]
      const target = matched ? `（账号 ${next?.accounts.find(item => item.id === matched)?.wxid ?? matched}）` : ''
      setFeedback({
        kind: 'success',
        text: result.source === 'memory-cfg'
          ? `已从微信进程只读提取主密钥并通过数据库校验${target}，未注入或修改微信。现在可以读取聊天记录。`
          : result.source === 'murmur-saved'
            ? `已复用 Murmur 之前保存的密钥并通过数据库校验${target}，无需重新 Hook。现在可以读取聊天记录。`
            : result.source === 'saved'
              ? `本次没有从微信内存读到新密钥（微信可能未登录），继续使用本机已保存且校验通过的密钥${target}。`
              : `密钥已捕获并通过数据库校验${target}。现在可以读取聊天记录。`,
      })
    } catch (error) {
      setFeedback({ kind: 'error', text: messageOf(error) })
    } finally {
      setOperation(null)
    }
  }

  async function importChats() {
    if (disabled || !canSync || !account) return
    setOperation('sync')
    setFeedback({ kind: 'working', text: '正在复制数据库快照、解密并整理聊天记录。数据较多时需要等待一会儿，请不要关闭服务。' })
    try {
      const result = await syncLocalWechat(account.id)
      const archive = await readLocalWechatArchive(account.id)
      const added = await onArchive(archive)
      await loadStatus(account.id)
      setFeedback({
        kind: 'success',
        text: added
          ? `已写入本地档案，新增 ${added.toLocaleString('zh-CN')} 条消息（本次读取 ${result.messages.toLocaleString('zh-CN')} 条、${result.contacts} 位联系人）。`
          : `已是最新，没有新增消息（本次读取 ${result.messages.toLocaleString('zh-CN')} 条、${result.contacts} 位联系人）。`,
      })
    } catch (error) {
      setFeedback({ kind: 'error', text: messageOf(error) })
    } finally {
      setOperation(null)
    }
  }

  return <section className="panel preferences-card local-wechat-card" aria-labelledby="preferences-local-wechat">
    <header className="preferences-card-header">
      <div>
        <h2 id="preferences-local-wechat">本机微信</h2>
        <p>优先从已登录的微信进程只读提取数据库主密钥，再解密并整理成与文件导入相同的统一档案；不注入、不修改微信。密钥只保存在本机服务，不返回浏览器。</p>
      </div>
      <span className={status?.accounts.some(item => item.hasKey) ? 'preferences-state is-configured' : 'preferences-state'}>{badge}</span>
    </header>

    {!status && loading && <p className="local-wechat-feedback" role="status">正在检测微信进程、数据库目录和抓取组件…</p>}
    {status && <>
      <dl className="local-wechat-facts">
        <div>
          <dt>取钥方式</dt>
          <dd>
            {status.supported
              ? <><strong>只读内存提取</strong><small>直接读取已登录微信进程里的密钥配置，不需要 Murmur，也不需要退出登录。{status.dll.found ? ' 旧版微信兼容组件 wx_key.dll 也已找到。' : ' 当前版本不需要 wx_key.dll。'}</small></>
              : <><strong>仅 Windows 支持自动取钥</strong><small>当前系统可继续使用离线导出文件。</small></>}
          </dd>
        </div>
        <div>
          <dt>微信进程</dt>
          <dd className={status.supported && !status.wechat.running ? 'is-missing' : ''}>
            {!status.supported
              ? <><strong>当前不是 Windows</strong><small>本机直连目前只支持 Windows 微信 4.x，可继续使用离线导出。</small></>
              : status.wechat.running
                ? <><strong>正在运行</strong><small>检测到 {status.wechat.processCount} 个 Weixin.exe / WeChat.exe 进程。</small></>
                : <><strong>未检测到微信进程</strong><small>请先打开微信并停在登录页，不要关闭程序。</small></>}
          </dd>
        </div>
        <div>
          <dt>本机账号</dt>
          <dd>
            {status.accounts.length
              ? <label className="local-wechat-select">
                  <select aria-label="选择要读取的微信账号" value={selected} onChange={event => { setSelected(event.target.value); setFeedback(null) }} disabled={operation !== null}>
                    {status.accounts.map(item => <option key={item.id} value={item.id}>
                      {item.wxid} · {item.hasKey ? (item.archiveReady ? '已读取过' : '已有密钥') : '待抓取'} · {item.dbCount} 个数据库
                    </option>)}
                  </select>
                </label>
              : <><strong>未找到微信数据库</strong><small>已查找：{status.searchedRoots?.length ? status.searchedRoots.join('；') : 'Documents\\xwechat_files'}。如果微信把文件保存在其他盘，请设置 WEJOURNEY_WECHAT_ROOT 指向包含 xwechat_files 的目录（或账号目录），然后重启服务。</small></>}
          </dd>
        </div>
      </dl>

      <ol className="local-wechat-steps">
        <li><strong>正常登录微信并保持运行。</strong>如刚启动微信，先打开几个聊天，让密钥配置完成初始化。</li>
        <li>点「抓取密钥」。微信 4.2.1.11 会走只读内存提取，不注入、不改内存，也不需要退出到登录页。</li>
        <li>密钥校验通过后，点「读取聊天记录」。工具会复制数据库快照、回放已提交的 WAL，再交给现有 wejourney 档案导入流程。</li>
      </ol>

      <div className="local-wechat-actions">
        <button type="button" className="button accent-button" disabled={disabled || !canCapture} onClick={() => void captureKey()}>
          {operation === 'capture' ? '正在读取并校验密钥…' : account?.hasKey ? '重新提取密钥' : '抓取密钥'}
        </button>
        <button type="button" className="button" disabled={disabled || !canSync} onClick={() => void importChats()}>
          {operation === 'sync' ? '正在读取聊天记录…' : account?.archiveReady ? '更新聊天记录' : '读取聊天记录'}
        </button>
        <button type="button" className="button" disabled={operation !== null} onClick={() => { setFeedback(null); void loadStatus() }}>重新检测</button>
      </div>

      {feedback && <p className={feedback.kind === 'error' ? 'local-wechat-feedback is-error' : feedback.kind === 'success' ? 'local-wechat-feedback is-success' : 'local-wechat-feedback'}
        role={feedback.kind === 'error' ? 'alert' : 'status'}>{feedback.text}</p>}
      <p className="local-wechat-note">读取完成后只会把聊天写进当前浏览器的本地档案；之后可以像文件导入的档案一样查看、搜索和生成回忆册。取钥优先走只读内存提取；旧版微信不匹配时才回退到可选的兼容 Hook。微信升级后若取钥失败，通常需要适配新版本的布局。</p>
    </>}
  </section>
}
