import { useState, type FormEvent } from 'react'
import { budgetRanges, defaultBudget, readBudget, saveBudget, type ResearchBudget } from '../../domain/research/budget'
import '../settings/research-options.css'

const limits = [
  ['rounds','补查轮数','填 0 关闭补查、抽读规划和专题查证。'],
  ['chapters','章节上限','材料足够时，按提纲分章撰写。'],
  ['concurrency','并发请求数','调低并发可减少服务商限流。'],
  ['maxCalls','模型请求上限','每份研究独立计算。'],
  ['maxTokens','输入 token 上限','含提示词预留，按估算值控制。'],
] as const

const switches = [
  ['scopeReview','核对主题','结合上下文核对初筛结果，每次最多 100 条。较长的对话会提前分批，计入总预算。'],
  ['sectionWriting','分章写作','自定义课题按提纲分章，再合成全文。'],
  ['edit','独立审稿','检查是否回答原问题，对照材料核实事实并润色。'],
  ['literature','自动查文献','论文模式可向 Crossref 提交通用检索词。关闭后仍可手动补查。'],
] as const

const presets = [
  { id: 'thrift', label: '省钱', note: '少补查、少分章、不做独立审稿', values: { ...defaultBudget, rounds: 1, chapters: 3, concurrency: 2, maxCalls: 36, maxTokens: 280_000, edit: false, sectionWriting: false, scopeReview: false } },
  { id: 'balanced', label: '均衡', note: '默认设置，适合大多数研究', values: { ...defaultBudget } },
  { id: 'deep', label: '深度', note: '更多补查与分章，请求上限更高', values: { ...defaultBudget, rounds: 3, chapters: 6, concurrency: 4, maxCalls: 180, maxTokens: 2_000_000 } },
] as const

export default function ResearchOptions({onSave}:{onSave?:(value:ResearchBudget)=>void}) {
  const [saved,setSaved]=useState(readBudget)
  const [draft,setDraft]=useState<ResearchBudget>(saved)
  const [status,setStatus]=useState('')
  const [error,setError]=useState('')
  const dirty=Object.keys(saved).some(k=>saved[k as keyof ResearchBudget]!==draft[k as keyof ResearchBudget])
  function change(next:ResearchBudget) {
    setStatus('');setError('');setDraft(next)
  }
  function apply(event:FormEvent<HTMLFormElement>) {
    event.preventDefault()
    try {
      const value=saveBudget(draft)
      setSaved(value);setDraft(value);onSave?.(value)
      setStatus('研究设置已保存。');setError('')
    } catch {setError('无法保存研究设置，请检查浏览器的本地存储权限。')}
  }
  return <form className="rs-options" onSubmit={apply} aria-label="研究预算">
    <div className="rs-options-presets" role="group" aria-label="预算预设">
      <span>快速预设</span>
      {presets.map(preset => <button key={preset.id} type="button" className="rs-preset" title={preset.note}
        onClick={()=>{change({...preset.values});setStatus('已填入「'+preset.label+'」预设，点击“保存研究设置”后生效。')}}>
        <strong>{preset.label}</strong><small>{preset.note}</small>
      </button>)}
    </div>
    <div className="rs-options-grid">{limits.map(([key,title,hint])=>{
      const [min,max]=budgetRanges[key]
      return <label key={key}><span>{title}</span>
        <input type="number" aria-label={title} required min={min} max={max} step={1}
          value={Number.isFinite(draft[key])?draft[key]:''}
          onChange={e=>change({...draft,[key]:e.target.valueAsNumber})}/>
        <small>{min.toLocaleString('zh-CN')}–{max.toLocaleString('zh-CN')} · {hint}</small>
      </label>
    })}</div>
    <div className="rs-options-switches">{switches.map(([key,title,hint])=>
      <label key={key}><input type="checkbox" checked={draft[key]} aria-label={title}
        onChange={e=>change({...draft,[key]:e.target.checked})}/>
        <span>{title}<small>{hint}</small></span>
      </label>)}</div>
    {draft.rounds>0&&Number.isFinite(draft.chapters)&&draft.chapters>=1&&<p>开放课题的全文超过 1 批时，模型可先抽读规划 1 次，再并行查证最多 {Math.min(6,Math.floor(draft.chapters))} 个专题。实际用量受总预算和并发设置限制。</p>}
    <p>达到上限会保留已读批次。服务端会为每次运行保存用量并按请求次数、输入 token 上限拦截：优先采用服务商返回的真实 usage，未返回时使用保守估算。模型输出与重试后的新运行按服务商定价另计。</p>
    <footer>
      {error?<span role="alert">{error}</span>:<span role="status">{dirty?'修改尚未保存，运行时仍使用已保存的设置。':status}</span>}
      <button type="button" className="button" onClick={()=>change({...defaultBudget})}>恢复默认</button>
      <button type="submit" className="button accent-button" disabled={!dirty}>保存研究设置</button>
    </footer>
  </form>
}
