import { useState, type FormEvent } from 'react'
import { budgetRanges, defaultBudget, readBudget, saveBudget, type ResearchBudget } from '../../domain/research/budget'
import '../settings/research-options.css'

const limits = [
  ['rounds','补查轮数','仅自定义课题，每轮最多查 4 次。填 0 关闭补查。'],
  ['chapters','章节上限','材料足够时，按提纲分章撰写。'],
  ['concurrency','并发请求数','调低并发可减少服务商限流。'],
  ['maxCalls','模型请求上限','每份研究独立计算。'],
  ['maxTokens','输入 token 上限','含提示词预留，按估算值控制。'],
] as const

const switches = [
  ['scopeReview','核对主题','多批次的主题研究会再核对初筛结果，排除同名作品等无关内容。每 100 条额外请求 1 次，计入总预算。'],
  ['sectionWriting','分章写作','自定义课题按提纲分章，再合成全文。'],
  ['edit','独立润色','写完后再做一次语言检查。'],
  ['literature','自动查文献','论文模式可向 Crossref 提交通用检索词。关闭后仍可手动补查。'],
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
    <p>这份设置适用于此浏览器后续的研究。达到上限时会保留已读批次。若全文已读完但写作预算不足，可从统计版重试写作。模型输出按服务商定价另计。</p>
    <footer>
      {error?<span role="alert">{error}</span>:<span role="status">{dirty?'修改尚未保存，运行时仍使用已保存的设置。':status}</span>}
      <button type="button" className="button" onClick={()=>change({...defaultBudget})}>恢复默认</button>
      <button type="submit" className="button accent-button" disabled={!dirty}>保存研究设置</button>
    </footer>
  </form>
}
