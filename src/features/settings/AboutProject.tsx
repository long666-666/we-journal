import { useCallback, useEffect, useRef, useState } from 'react'
import {
  AlertCircle, ArrowUpRight, AudioLines, Bug, CheckCircle2, Download, ExternalLink,
  Github, Info, Package, RefreshCw,
} from 'lucide-react'
import {
  PROJECT_INFO, compareProjectVersions, fetchLatestRelease,
  type LatestRelease, type VersionRelation,
} from '../../domain/projectInfo'
import './about-project.css'

type UpdateState =
  | { phase: 'checking' }
  | { phase: 'error'; message: string }
  | { phase: 'done'; release: LatestRelease | null; relation: VersionRelation }

const projectLinks = [
  { href: PROJECT_INFO.repository, title: 'GitHub 仓库', detail: 'long666-666/we-journal · 源码与开发文档', icon: Github },
  { href: PROJECT_INFO.releases, title: '发布版本', detail: '下载 Windows 便携版，查看每次更新', icon: Package },
  { href: PROJECT_INFO.issues, title: '问题反馈', detail: '报告问题、提出建议或参与讨论', icon: Bug },
] as const

const publishedFormat = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: 'long', day: 'numeric' })

function publishedDate(value?: string) {
  if (!value) return ''
  const date = new Date(value)
  return Number.isFinite(date.valueOf()) ? publishedFormat.format(date) : ''
}

export default function AboutProject() {
  const [state, setState] = useState<UpdateState>({ phase: 'checking' })
  const requestId = useRef(0)

  const checkUpdates = useCallback(async () => {
    const id = ++requestId.current
    setState({ phase: 'checking' })
    try {
      const release = await fetchLatestRelease(AbortSignal.timeout(16_000))
      if (id !== requestId.current) return
      setState({
        phase: 'done',
        release,
        relation: release ? compareProjectVersions(PROJECT_INFO.version, release.version) : 'unknown',
      })
    } catch (error) {
      if (id !== requestId.current) return
      setState({
        phase: 'error',
        message: error instanceof Error && error.message ? error.message : '检查更新失败，请稍后重试。',
      })
    }
  }, [])

  useEffect(() => {
    void checkUpdates()
    return () => { requestId.current += 1 }
  }, [checkUpdates])

  const releaseLink = <a className="about-inline-link" href={PROJECT_INFO.releases} target="_blank" rel="noopener noreferrer">
    打开发布页面<ExternalLink size={13} aria-hidden="true" />
  </a>

  function updateResult() {
    if (state.phase === 'checking') return <div className="about-update__result is-checking" role="status">
      <RefreshCw size={17} className="is-spinning" aria-hidden="true" />
      <span>正在向 GitHub 查询最新发布版本…</span>
    </div>

    if (state.phase === 'error') return <div className="about-update__result is-error" role="alert">
      <AlertCircle size={17} aria-hidden="true" />
      <span>{state.message}</span>
      {releaseLink}
    </div>

    const { release, relation } = state
    if (!release) return <div className="about-update__result" role="status">
      <Info size={17} aria-hidden="true" />
      <span>项目还没有发布公开的 Release。当前版本 v{PROJECT_INFO.version}。</span>
      {releaseLink}
    </div>

    const date = publishedDate(release.publishedAt)
    if (relation === 'newer') return <div className="about-update__result is-available" role="status">
      <Download size={18} aria-hidden="true" />
      <span><strong>发现新版本 v{release.version}</strong><small>当前 v{PROJECT_INFO.version}{date ? ` · 发布于 ${date}` : ''}</small></span>
      <div className="about-update__actions">
        {release.downloadUrl && <a className="button accent-button" href={release.downloadUrl} target="_blank" rel="noopener noreferrer">
          <Download size={15} aria-hidden="true" />下载便携版
        </a>}
        <a className="button" href={release.url} target="_blank" rel="noopener noreferrer">
          发布说明<ExternalLink size={14} aria-hidden="true" />
        </a>
      </div>
    </div>

    if (relation === 'current') return <div className="about-update__result is-success" role="status">
      <CheckCircle2 size={17} aria-hidden="true" />
      <span><strong>已是最新版本</strong> · v{PROJECT_INFO.version}</span>
    </div>

    if (relation === 'ahead') return <div className="about-update__result" role="status">
      <Info size={17} aria-hidden="true" />
      <span>当前版本 v{PROJECT_INFO.version} 比线上最新的 v{release.version} 还新，可能正在使用尚未发布的开发版本。</span>
    </div>

    return <div className="about-update__result" role="status">
      <AlertCircle size={17} aria-hidden="true" />
      <span>无法比较版本号：当前 v{PROJECT_INFO.version}，线上最新 v{release.version}。</span>
      <a className="about-inline-link" href={release.url} target="_blank" rel="noopener noreferrer">查看发布页面<ExternalLink size={13} aria-hidden="true" /></a>
    </div>
  }

  return <section className="panel preferences-card about-project" aria-labelledby="preferences-about">
    <header className="preferences-card-header about-project__header">
      <div className="about-project__identity">
        <span className="about-project__mark" aria-hidden="true"><AudioLines size={26} /></span>
        <div>
          <h2 id="preferences-about">WeJourney · 命运日记</h2>
          <p>把和朋友的聊天，整理成能翻阅、能搜索、能回到原话的回忆册。</p>
        </div>
      </div>
      <span className="about-version" aria-label={`当前版本 ${PROJECT_INFO.version}`}>v{PROJECT_INFO.version}</span>
    </header>

    <p className="about-project__intro">这是一个本地优先的开源项目。聊天档案、人物记忆和书稿保存在当前浏览器，模型地址与微信密钥等配置保存在本机服务；只有你主动使用所配置的 AI 服务时，相关内容才会发送给该服务。也欢迎到 GitHub 查看源码、下载新版或一起改进它。</p>

    <div className="about-project__links" aria-label="项目链接">
      {projectLinks.map(({ href, title, detail, icon: Icon }) => <a key={title} className="about-link" href={href} target="_blank" rel="noopener noreferrer">
        <span className="about-link__icon" aria-hidden="true"><Icon size={19} /></span>
        <span className="about-link__text"><strong>{title}</strong><small>{detail}</small></span>
        <ArrowUpRight size={17} aria-hidden="true" />
      </a>)}
    </div>

    <div className="about-update">
      <div className="about-update__copy">
        <span className="about-update__icon" aria-hidden="true"><RefreshCw size={18} /></span>
        <div>
          <h3>检查更新</h3>
          <p>从 GitHub Releases 获取最新正式版。发布页提供 Windows 便携版下载，不会自动安装任何内容。</p>
        </div>
      </div>
      <button type="button" className="button" onClick={() => void checkUpdates()} disabled={state.phase === 'checking'}>
        <RefreshCw size={16} className={state.phase === 'checking' ? 'is-spinning' : undefined} aria-hidden="true" />
        {state.phase === 'checking' ? '正在检查…' : '检查更新'}
      </button>
    </div>
    {updateResult()}
  </section>
}
