import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { ArrowUpRight, Check, LockKeyhole, Sparkles, X } from 'lucide-react'
import type { Contact, Message } from '../../domain/types'
import { blankMemory, type PortraitMemory, type usePortrait } from '../../domain/portraits'
import { formatWorkEstimate } from '../../domain/workEstimate'

export const kinds: Record<PortraitMemory['kind'], string> = {
  fact: '基础档案', impression: '人物印象', relationship: '相处方式', event: '共同经历',
  plan: '约定与计划', joke: '只有我们懂的梗', interest: '兴趣与近况',
}
export const statuses: Record<PortraitMemory['status'], string> = {
  ongoing: '持续中', happened: '已发生', unknown: '待确认', cancelled: '已取消', joke: '玩笑', past: '已过时',
}
export const sources = { manual: '手动记录', model: 'AI 整理', local: '本机整理' }
export const readableError = (error: unknown) => error instanceof Error ? error.message : '操作未完成，请重试。'
export const formatNumber = (n:number) => n.toLocaleString('zh-CN')
type DialogProps = { close: () => void; title: string; children: ReactNode; busy?: boolean }

export function PortraitDialog({ close, title, children, busy }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()
  useEffect(() => { ref.current?.showModal() }, [])
  return <dialog className="pt-dialog panel" aria-labelledby={id} ref={ref} onClose={close}
    onCancel={e => { if (busy) e.preventDefault() }}>
    <header><h2 id={id}>{title}</h2>
      <button type="button" className="pt-icon" aria-label="关闭" disabled={busy} onClick={close}><X size={19}/></button>
    </header>
    {children}
  </dialog>
}

export type EditorSeed = { id?: string; kind: PortraitMemory['kind'] }
type EditProps = {
  seed: EditorSeed; record?: PortraitMemory; contact: Contact; close: () => void
  save: (memory: PortraitMemory) => Promise<void>
}

export function EditMemory({ seed, record, contact, close, save }: EditProps) {
  const [value, set] = useState<PortraitMemory>(() => record ? (record.gender ? {...record,forWriting:false,forImage:false} : record) : {
    ...blankMemory(), kind: seed.kind, subject: ['fact','impression','interest'].includes(seed.kind) ? 'other' : 'both',
    status: seed.kind === 'event' ? 'happened' : seed.kind === 'joke' ? 'joke' : seed.kind === 'impression' ? 'unknown' : 'ongoing',
    locked: true, source: 'manual', forImage:seed.kind!=='impression',
  })
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  function field<K extends keyof PortraitMemory>(key: K, next: PortraitMemory[K]) {
    set(prev => ({ ...prev, [key]:next }))
  }
  async function submit() {
    const description = value.description.trim()
    if (!description) { setError('请先写下想保存的内容。'); return }
    if (value.first && value.last && value.last < value.first) { setError('最近日期不能早于首次日期。'); return }
    const title = value.title.trim() || Array.from(description.split(/[，。！？；\n]/u).find(Boolean) || description).slice(0,22).join('')
    const next: PortraitMemory = { ...value, source:'manual', locked:true, title, description }
    delete next.gender
    setBusy(true)
    setError('')
    try { await save(next); close() }
    catch (err) { setBusy(false); setError(readableError(err)) }
  }
  return <PortraitDialog title={record ? '编辑记忆' : '添加记忆'} close={close} busy={busy}>
    <form className="pt-form" onSubmit={e => { e.preventDefault(); void submit() }}>
      <label>记忆内容<textarea required rows={4} maxLength={600} value={value.description} autoFocus
        onChange={e => field('description',e.target.value)}
        placeholder="比如，我们是大学室友。他嘴上爱开玩笑，总记得给我占座。"/></label>
      <label>标题<small>可留空，将从内容中选取</small>
        <input value={value.title} maxLength={80} onChange={e => field('title',e.target.value)} placeholder="给这段记忆起个名字"/></label>
      <div className="pt-fields">
        <label>分类<select value={value.kind} onChange={e => {
          const kind=e.target.value as PortraitMemory['kind']
          field('kind',kind)
          if (!record) {
            field('subject',['fact','impression','interest'].includes(kind)?'other':'both')
            if (kind==='impression') field('forImage',false)
          }
          if (kind==='joke') field('status','joke')
          else if (value.status==='joke' || !record) field('status',kind==='event'?'happened':kind==='impression'?'unknown':'ongoing')
        }}>{Object.entries(kinds).map(([k,v])=><option value={k} key={k}>{v}</option>)}</select></label>
        <label>关于谁<select value={value.subject} onChange={e=>field('subject',e.target.value as PortraitMemory['subject'])}>
          <option value="other">{contact.name}</option><option value="self">我</option><option value="both">我们俩</option>
        </select></label>
        <label>状态<select value={value.status} onChange={e=>field('status',e.target.value as PortraitMemory['status'])}>
          {Object.entries(statuses).map(([k,v])=><option value={k} key={k}>{v}</option>)}</select></label>
      </div>
      <div className="pt-fields pt-dates">
        <label>首次日期<small>可选</small><input type="date" value={value.first} max={value.last || '9999-12-31'} onChange={e=>field('first',e.target.value)}/></label>
        <label>最近日期<small>可选</small><input type="date" value={value.last} min={value.first} max="9999-12-31" onChange={e=>field('last',e.target.value)}/></label>
      </div>
      {record?.gender && <p className="pt-note">这里仅修改记忆内容。需要更正配图使用的性别，请在「双方背景」中修改。</p>}
      <div className="pt-checks">
        <label><input type="checkbox" checked={value.forWriting} onChange={e=>field('forWriting',e.target.checked)}/>用于日记</label>
        <label><input type="checkbox" checked={value.forImage} onChange={e=>field('forImage',e.target.checked)}/>用于生图</label>
      </div>
      <p className="pt-note"><LockKeyhole size={15}/>手动记录会自动锁定。勾选用途后，相关内容可能随新任务发给已配置的模型。</p>
      {error && <p role="alert">{error}</p>}
      <footer><button className="button" type="button" disabled={busy} onClick={close}>取消</button>
        <button className="button accent-button" disabled={busy}><Check size={15}/>{busy ? '保存中…' : '保存记忆'}</button></footer>
    </form>
  </PortraitDialog>
}

export function EvidenceDialog({ memory, contact, messages, close, open }: {
  memory: PortraitMemory; contact: Contact; messages: Map<string,Message>; close: () => void; open: (id: string) => void
}) {
  const links = memory.evidenceIds.map(id => messages.get(id)).filter((m): m is Message => !!m).sort((a,b) => a.at.localeCompare(b.at))
  const [limit, setLimit] = useState(36)
  return <PortraitDialog title="相关聊天" close={close}>
    <div className="pt-form pt-evidence">
      <strong>{memory.title}</strong>
      {links.slice(0,limit).map(item => <button key={item.id} type="button" onClick={() => open(item.id)}>
        <span><strong>{item.sender==='self' ? '我' : contact.name}</strong>
          <time>{item.at.slice(0,16).replace('T',' ')}</time><ArrowUpRight size={15}/></span>
        <span>{item.text}</span>
      </button>)}
      {links.length>limit && <button className="button" onClick={()=>setLimit(n=>n+36)}>更多原话</button>}
      {links.length<memory.evidenceIds.length && <p>有 {memory.evidenceIds.length-links.length} 条原话暂时无法在当前档案中找到。</p>}
    </div>
  </PortraitDialog>
}

type AnalysisProps = Pick<ReturnType<typeof usePortrait>,'newCount'|'totalCount'|'estimatedBatches'|'fullBatches'|'estimateAnalysis'> & {
  contact: Contact; close: () => void; start: (full:boolean) => void; demo: boolean
}

export function AnalysisDialog({ newCount, totalCount, estimatedBatches, fullBatches, estimateAnalysis, start, close, contact, demo }: AnalysisProps) {
  const firstRun = newCount===totalCount
  const [full, setFull] = useState(newCount===0)
  const count = full ? totalCount : newCount
  const batches = full ? fullBatches : estimatedBatches
  const estimate = useMemo(()=>estimateAnalysis(full),[estimateAnalysis,full])
  return <PortraitDialog title="分析人物画像" close={close}>
    <div className="pt-form">
      <p>整理你与 <strong>{contact.name}</strong> 的私聊，提取双方背景、相处方式、重要经历和共同记忆。锁定的记录会保留。</p>
      {!firstRun && <div className="pt-scope">
        <button type="button" aria-pressed={!full} disabled={!newCount} onClick={()=>setFull(false)}>
          <strong>只分析新增</strong><span>{formatNumber(newCount)} 条消息</span></button>
        <button type="button" aria-pressed={full} onClick={()=>setFull(true)}>
          <strong>重新分析全部</strong><span>{formatNumber(totalCount)} 条消息</span></button>
      </div>}
      <div className="pt-estimate" aria-live="polite">
        <strong>{formatNumber(count)} 条消息 · 预计 {formatNumber(batches)} 批</strong>
        {estimate && <div className="pt-budget">{formatWorkEstimate(estimate)}</div>}
        {estimate && <p className="pt-note">按本次批次和上下文估算，实际耗时和用量取决于模型响应。开始后可在后台日志查看。</p>}
        <p>{demo ? '本次使用虚构的演示聊天。' : ''}所选文字、时间、少量相邻消息和可用于日记的历史 AI 记忆标题会发送至<a href="#settings">设置</a>中的文本模型，服务商可能按用量收费。</p>
      </div>
      <p className="pt-note">可以切换到其他页面。刷新或关闭当前标签页会中断分析，已完成的批次会保留。</p>
      <footer><button className="button" onClick={close}>取消</button>
        <button className="button accent-button" disabled={!count} onClick={()=>start(full)}><Sparkles size={16}/>开始分析</button></footer>
    </div>
  </PortraitDialog>
}
