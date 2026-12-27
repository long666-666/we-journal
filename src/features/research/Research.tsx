import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { ArrowLeft, ArrowRight, ArrowUpRight, BookOpen, Check, ChevronRight, Download, FileText, FlaskConical, HeartHandshake, LibraryBig, LoaderCircle, MoonStar, PenLine, Plus, RotateCw, Search, Sparkles, Trash2, Upload, Utensils, X, Zap } from 'lucide-react'
import type { Archive } from '../../domain/types'
import { analysisNames, type AnalysisKey, type ResearchMode, type ResearchReport, type ResearchSkill, type SkillKind } from '../../domain/research/types'
import { enrichReport } from '../../domain/research/layout'
import { blankSkill, builtinSkills, charts, checkSkill, effectiveSkill, importSkill, intentNames, kinds, serializeSkill, splitList, writingStyles } from '../../domain/research/skills'
import { all, clearReviewCache, put, remove } from '../../domain/research/store'
import { collectLiterature, supplementReferences } from '../../domain/research/literature'
import { cancelRun, createSkill, estimateResearch, readLogs, readModel, rewriteResearch, runResearch, subscribe, unlinkReport } from '../../domain/research/runner'
import { draftExplanation, draftReason } from '../../domain/research/reportState'
import { isSystemMessage } from '../../domain/editorialMessages'
import { formatWorkEstimate } from '../../domain/workEstimate'
import { publicAsset } from '../../domain/publicAsset'
import { readBudget } from '../../domain/research/budget'
import { canInvestigate } from '../../domain/research/investigate'
import { supportsBackground, type WritingPermission } from '../../domain/research/portraitHints'
import PortraitHints from './PortraitHints'
import { Avatar } from '../overview/Overview'
import Paper from './Paper'
import ResearchOptions from './ResearchOptions'
import './research.css'

type Props = { archive:Archive; demo:boolean; tab?:string; itemId?:string; onOpenChat:(contactId:string,messageId:string)=>void; onImport:()=>void }
const route=(tab='',id='')=> '#research'+(tab?'/'+tab:'')+(id?'/'+encodeURIComponent(id):'')
const go=(tab='',id='')=>{ location.hash=route(tab,id) }
const number=(value:number)=>value.toLocaleString('zh-CN')
const problem=(error:unknown)=>error instanceof Error?error.message:'操作未完成，请重试。'
const icons = { goodnight:MoonStar, affinity:HeartHandshake, dinner:Utensils, topic:FlaskConical }
const suggestions=['我的舍友是不是奶龙？','舍友反复提到哪些爱好，哪些只是临时想试试？','我们的旅行计划有多少次停在了收藏夹？','我们之间的梗是怎么从一个人的口头禅变成两个人的？']
type Intent=NonNullable<ResearchSkill['intent']>
type Style=NonNullable<ResearchSkill['style']>
const intentHints:Record<Intent,string>={
  behavior:'从具体言行里看哪些地方像、哪些地方不像。即使聊天里没提角色名，也能找到故事。',
  reference:'看谁先这样叫，谁接住了这个梗，后来有没有再用。单纯提到角色会分开记录。',
  study:'围绕原问题找具体事件，对照彼此的说法和后来的进展。',
}
function StyleSelect({style,onChange,label='写作风格'}:{style:Style;onChange:(next:Style)=>void;label?:string}) {
  return <label>{label}<select aria-label={label} value={style} onChange={e=>onChange(e.target.value as Style)}>
    {Object.entries(writingStyles).map(([key,name])=><option key={key} value={key}>{name}</option>)}
  </select></label>
}
const analysisModes = {
  local: {name:'快速分析', hint:'本机统计', icon:Zap},
  deep: {name:'深度分析', hint:'全文阅读', icon:BookOpen},
  paper: {name:'论文研究', hint:'全文与文献', icon:LibraryBig},
} as const
const focusLabels = { both:'我和好友', self:'只看我', other:'只看好友' }
const groupLabels = { episode:'按事件合并', day:'按天合并', message:'按消息统计' }
const modeNames=Object.keys(analysisModes) as ResearchMode[]
function reportLabel(report:ResearchReport) {
  const draft=draftReason(report)
  if(draft)return draft==='insufficient'?'底稿 · 证据不足':'底稿 · 写作未完成'
  if(report.mode==='deep'||report.mode==='paper')return analysisModes[report.mode].name
  return report.ai?'AI 撰写':report.reviewed?'已复核':'本机统计'
}
const timestamp=(iso:string)=>new Date(iso).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})
function downloadSkill(skill:ResearchSkill) {
  const anchor=document.createElement('a')
  anchor.href=URL.createObjectURL(new Blob([serializeSkill(skill)],{type:'application/json'}))
  anchor.download=skill.name.replace(/[^\p{L}\p{N} _-]/gu,'')+'.skill.json'
  anchor.click()
  setTimeout(()=>URL.revokeObjectURL(anchor.href),10_000)
}

function Dialog({title,close,children,variant=''}:{title:string;close:()=>void;children:ReactNode;variant?:string}) {
  const ref=useRef<HTMLDialogElement>(null)
  useEffect(()=>{ref.current?.showModal()},[])
  return <dialog ref={ref} aria-label={title} className={'rs-modal '+variant} onClose={close}>
    <header><h2>{title}</h2><button className="rs-icon" aria-label="关闭" onClick={close}><X size={19}/></button></header>
    {children}
  </dialog>
}

function SkillCard({skill,index,run,edit,deleteSkill}:{skill:ResearchSkill;index:number;run:()=>void;edit:()=>void;deleteSkill:()=>void}) {
  const Icon=icons[skill.kind]
  const plan=effectiveSkill(skill)
  return <article className="rs-card" data-kind={skill.kind}>
    <div className="rs-card-top"><span className="rs-stamp"><Icon size={24} strokeWidth={1.65}/></span>
      <span>{skill.builtin?'内置 · '+kinds[skill.kind]:'自建 · v'+skill.version}</span>
      <em>№ {String(index+1).padStart(2,'0')}</em></div>
    <h3>{skill.name}</h3><p>{skill.goal}</p>
    {skill.kind==='topic'&&<div className="rs-card-meta">{intentNames[plan.intent]} · {focusLabels[plan.focus]} · {plan.dimensions.length} 个维度</div>}
    <footer><button className="rs-link" onClick={run}>开始分析 <ArrowRight size={16}/></button>
      <button className="rs-icon" aria-label={'编辑方案 · '+skill.name} title={skill.builtin?'复制并修改方案':'编辑方案'} onClick={edit}><PenLine size={16}/></button>
      <button className="rs-icon" aria-label={'导出方案 · '+skill.name} title="导出 Skill" onClick={()=>downloadSkill(skill)}><Download size={16}/></button>
      {!skill.builtin&&<button className="rs-icon" aria-label={'删除方案 · '+skill.name} title="删除方案" onClick={deleteSkill}><Trash2 size={16}/></button>}
    </footer>
  </article>
}

function Dimensions({value=[],change}:{value:ResearchSkill['dimensions'];change:(next:ResearchSkill['dimensions'])=>void}) {
  const update=(index:number,key:'name'|'rule',text:string)=>change(value.map((d,i)=>index===i?{...d,[key]:text}:d))
  return <section className="rs-dimensions" aria-label="观察维度">
    <div className="rs-row"><h3>观察维度</h3>
      <div className="rs-actions">
        <button type="button" className="rs-link" onClick={()=>change(undefined)}>套用推荐</button>
        <button type="button" className="rs-link" disabled={value.length>=8} onClick={()=>change([...value,{name:'',rule:''}])}><Plus size={15}/>添加维度</button>
      </div>
    </div>
    <small>写清楚什么样的对话能作证，哪些只是玩笑、转述或反例。最多 8 项。</small>
    {value.map((dimension,index)=><div className="rs-dimension" key={index}>
      <b>{String(index+1).padStart(2,'0')}</b>
      <input aria-label={'维度 '+(index+1)+' 名称'} maxLength={20} value={dimension.name} onChange={e=>update(index,'name',e.target.value)} placeholder="例如，反复选择"/>
      <button type="button" aria-label={'删除维度 '+(index+1)} title="删除维度" disabled={value.length===1} className="rs-icon" onClick={()=>change(value.filter((_,i)=>i!==index))}><X size={15}/></button>
      <textarea rows={2} maxLength={200} aria-label={'维度 '+(index+1)+' 判断标准'} value={dimension.rule} onChange={e=>update(index,'rule',e.target.value)}
        placeholder="例如，记录本人主动做出的选择。同一次商量里反复提起，只算一次。"/>
    </div>)}
  </section>
}

const analysisHints:Record<AnalysisKey,string>={
  months:'哪几个月聊得最多',shared:'哪些天两人都提到了',mix:'各自更常聊什么',
  hours:'一天里什么时候聊',activity:'两人聊得多的日子重合吗',calendar:'哪几天格外热闹',
  shift:'前后两段有什么变化',sequence:'从一个话题聊到另一个',responses:'多久能等到下一句',
  spread:'通常要等多久',comparison:'哪些话题出现得最多',moments:'按时间回看关键对话',
}
function AnalysisChoices({value=[],change}:{value?:AnalysisKey[];change:(next?:AnalysisKey[])=>void}) {
  function toggle(key:AnalysisKey) {
    const next=value.includes(key)?value.filter(k=>k!==key):[...value,key]
    change(next.length?next:undefined)
  }
  return <section className="rs-analyses" aria-label="分析角度">
    <div className="rs-row">
      <h3>分析角度 <small aria-live="polite">{value.length?'已选 '+value.length+' 项':'仅专题发现'}</small></h3>
      <button type="button" className="rs-link" disabled={!value.length} onClick={()=>change()}><RotateCw size={14}/>清空选项</button>
    </div>
    <small>有多项发现时会自动整理成专题表。下面的统计图可供写作时选用，阅读时还能通过「图表编排」自由增减。</small>
    <div className="rs-analysis-grid">
      {(Object.keys(analysisNames) as AnalysisKey[]).map(key=><button type="button" key={key} aria-pressed={value.includes(key)}
        aria-label={analysisNames[key]} onClick={()=>toggle(key)}>
        <span>{analysisNames[key]}</span><Check aria-hidden="true" size={14} strokeWidth={2.4}/>
        <small>{analysisHints[key]}</small>
      </button>)}
    </div>
  </section>
}

function Creator({initial,save,goal:seed,onBack,fresh,autoDesign,onDesignStarted}:{
  initial?:ResearchSkill;save:(skill:ResearchSkill,run:boolean)=>Promise<void>;goal:string;onBack:()=>void
  fresh:boolean;autoDesign:boolean;onDesignStarted:()=>void
}) {
  const [value,setValue]=useState<ResearchSkill>(()=>initial??blankSkill(seed))
  const resolved=effectiveSkill(value)
  const [request,setRequest]=useState(initial?'':seed)
  const [designed,setDesigned]=useState(!!initial)
  const [independent,setIndependent]=useState(fresh)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [revision,setRevision]=useState(0)
  const controller=useRef<AbortController|null>(null)
  const prompt=useRef<HTMLTextAreaElement>(null)
  const byIntent=useRef(new Map<Intent,ResearchSkill>())
  useEffect(()=>()=>controller.current?.abort(),[])
  useEffect(()=>{
    if(!autoDesign||initial||fresh||!seed.trim())return
    // A form submission starts exactly one job, including a StrictMode remount.
    let active=true
    queueMicrotask(()=>{if(active){onDesignStarted();void ask()}})
    return ()=>{active=false}
  },[autoDesign])
  useEffect(()=>{
    if(independent&&!designed) {prompt.current?.focus();prompt.current?.select()}
  },[independent,designed])
  function rethink() {
    const text=value.goal
    byIntent.current.clear()
    setValue(blankSkill(text));setRequest(text)
    setIndependent(true);setDesigned(false);setError('');setRevision(r=>r+1)
  }
  function changeIntent(intent:Intent) {
    if(intent===resolved.intent)return
    byIntent.current.set(resolved.intent,value)
    const remembered=byIntent.current.get(intent)
    const next=remembered?{...remembered,goal:value.goal,name:value.name}:{
      ...blankSkill(value.goal),name:value.name,intent,instructions:intentHints[intent],
      anchor:intent==='study'?undefined:value.anchor,
    }
    setValue(next);setRevision(r=>r+1);setError('')
  }
  function changeGoal(text:string) {
    setValue(old=>({...old,goal:text,questions:!old.questions.length||old.questions.length===1&&old.questions[0]===old.goal.slice(0,120)
      ?[text.slice(0,120)].filter(Boolean):old.questions}))
  }
  function field<K extends keyof ResearchSkill>(name:K,next:ResearchSkill[K]) { setValue(old=>({...old,[name]:next})) }
  async function ask() {
    if(!request.trim()||busy) return
    const job=new AbortController()
    controller.current=job
    setBusy(true);setError('')
    try {
      const plan=await createSkill(request.trim(),designed?checkSkill(value):undefined,job.signal)
      byIntent.current.clear()
      setValue(effectiveSkill(plan));setRevision(r=>r+1);setDesigned(true);setRequest('')
    } catch(e){if(!job.signal.aborted)setError(problem(e))}
    finally{setBusy(false)}
  }
  async function finish(run:boolean) {
    try{
      const update=initial&&!initial.builtin&&!independent
      const next=checkSkill({...resolved,id:update?initial.id:crypto.randomUUID(),
        version:update?initial.version+1:1})
      setError('');await save(next,run)
    }catch(e){setError(problem(e))}
  }
  return <div className="rs-builder">
    <div className="rs-brief"><button className="rs-link" onClick={onBack}><ArrowLeft size={16}/> 返回广场</button>
      <h2>{designed?'继续调整研究方案':independent?'重新理解问题':'你想研究什么？'}</h2>
      <p>{designed?'可以让 AI 调整研究角度、补充一个线索，或换种口吻来写。':independent?'用自己的话重新提问。AI 会从头设计，保存为新方案，旧方案和报告都会保留。':'用平时说话的方式提问。AI 会选择观察角度、证据和合适的文风。'}</p>
      <textarea disabled={busy} ref={prompt} aria-label="研究目标或修改意见" rows={5} maxLength={600} value={request} onChange={e=>setRequest(e.target.value)} placeholder={designed?'比如，重点看他做过的事，写得像损友给他颁奖。':'比如，我的舍友是不是奶龙？'}/>
      <div className="rs-actions">
        {busy?<button className="button" onClick={()=>controller.current?.abort()}>停止生成</button>:<>
          {designed&&<button className="rs-link" title="只保留提问，从头生成一份新方案" onClick={rethink}><RotateCw size={15}/>重新理解</button>}
          <button disabled={!request.trim()} className="button accent-button" onClick={()=>void ask()}><Sparkles size={16}/>{designed?'AI 修改方案':'AI 生成方案'}</button></>}
      </div>
      <small>仅将目标和已有方案发给<a href="#settings">文本模型</a>，创建时不读取聊天。</small>
      {!designed&&<div className="rs-inspire"><strong>试试这些问题</strong>{suggestions.map(s=><button key={s} disabled={busy} onClick={()=>{setRequest(s);prompt.current?.focus()}}>{s}<ArrowUpRight size={15}/></button>)}</div>}
      {error&&<p role="alert">{error}</p>}
    </div>
    <section className="rs-form panel"><div className="rs-row"><h2>研究方案</h2><span>{busy?'正在生成…':designed?'可直接修改':'也可以手动填写'}</span></div>
      <fieldset disabled={busy} key={revision}>
        <label>原始问题<textarea value={value.goal} rows={2} maxLength={600} placeholder="这份报告要回答什么？" onChange={e=>changeGoal(e.target.value)}/></label>
        <label>Skill 名称<input value={value.name} placeholder="给这个研究起个名字" maxLength={40} onChange={e=>field('name',e.target.value)}/></label>
        <div className="rs-form-grid">
          {value.kind==='topic'&&<label>研究角度<select value={resolved.intent} onChange={e=>changeIntent(e.target.value as Intent)}>
            {Object.entries(intentNames).map(([key,name])=><option key={key} value={key}>{name}</option>)}
          </select></label>}
          <StyleSelect style={resolved.style} onChange={next=>field('style',next)}/>
        </div>
        {value.kind==='topic'&&<div className="rs-lens">
          <p>{intentHints[resolved.intent]}</p>
          {resolved.intent!=='study'&&<label>{resolved.intent==='behavior'?'用来作比较的角色或梗':'要研究的称呼'}
            <input maxLength={40} value={value.anchor??''} placeholder="只填公开的角色名或梗，别填真实姓名" onChange={e=>field('anchor',e.target.value)}/>
          </label>}
          <div className="rs-tags" aria-label="观察角度">{resolved.dimensions.map((d,i)=><span key={i}>{d.name||'待命名'}</span>)}</div>
        </div>}
        <details className="rs-method rs-extra">
          <summary>背景理解与写法{value.background?' · 已填写':''}</summary>
          <div>
            {value.kind==='topic'&&<label>背景理解<small>可以补充你们对这个梗的理解</small>
              <textarea value={value.background??''} rows={3} maxLength={400} placeholder="有哪些特征值得观察？你们平时怎么理解它？" onChange={e=>field('background',e.target.value)}/>
            </label>}
            <label>叙事方向<textarea value={value.narrative??''} rows={3} maxLength={300} placeholder="例如，从一次好笑的反差讲起，结尾直接回答我的问题。" onChange={e=>field('narrative',e.target.value)}/></label>
          </div>
        </details>
        <details className="rs-method rs-extra">
          <summary>观察维度与统计规则 · {focusLabels[resolved.focus]}</summary>
          <div><div className="rs-form-grid">
          <label>统计方法<select value={value.kind} onChange={e=>{
            const kind=e.target.value as SkillKind
            byIntent.current.clear()
            setValue(old=>({...old,kind,dimensions:undefined,analyses:undefined,literature:undefined,intent:undefined,anchor:undefined,background:undefined,focus:undefined,grouping:undefined}))
          }}>{Object.entries(kinds).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
          <label>图表偏好<select value={value.chart} onChange={e=>field('chart',e.target.value as ResearchSkill['chart'])}>{Object.entries(charts).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
        </div>
        <label>研究问题<small>每行一个，最多 6 个</small><textarea rows={3} defaultValue={value.questions.join('\n')} onChange={e=>field('questions',e.target.value.split('\n').map(t=>t.trim()).filter(Boolean))}/></label>
        {value.kind==='topic'&&<>
          <div className="rs-form-grid">
            <label>观察对象<select value={resolved.focus} onChange={e=>field('focus',e.target.value as ResearchSkill['focus'])}>{Object.entries(focusLabels).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
            <label>统计单位<select value={value.grouping??'episode'} onChange={e=>field('grouping',e.target.value as ResearchSkill['grouping'])}>{Object.entries(groupLabels).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
          </div>
          <Dimensions value={resolved.dimensions} change={next=>field('dimensions',next)}/>
          <AnalysisChoices value={value.analyses} change={next=>field('analyses',next)}/>
        </>}
        <label>AI 判断标准<small>全文阅读时使用</small><textarea rows={4} maxLength={600} value={value.instructions} onChange={e=>field('instructions',e.target.value)}/></label>
        <label>学术检索词<small>论文研究使用，填写公开英文短语</small>
          <input value={value.literature??''} maxLength={120} placeholder={resolved.literature} onChange={e=>field('literature',e.target.value)}/>
        </label>
          </div>
        </details>
        <details className="rs-method rs-extra">
          <summary>检索词、排除词与会话间隔</summary>
          <div>
            <label>检索词<small>用逗号分隔，全文阅读也会检查未命中的消息</small><textarea rows={2} defaultValue={value.keywords.join('，')} onChange={e=>field('keywords',splitList(e.target.value))}/></label>
            <div className="rs-form-grid"><label>排除词<input defaultValue={value.exclusions.join('，')} placeholder="可留空" onChange={e=>field('exclusions',splitList(e.target.value))}/></label>
              <label>静默间隔（分钟）<input type="number" min={1} max={1440} value={value.gapMinutes||''} onChange={e=>field('gapMinutes',Number(e.target.value))}/></label></div>
          </div>
        </details>
        <div className="rs-actions"><button className="button" onClick={()=>void finish(false)}>保存方案</button><button className="button accent-button" onClick={()=>void finish(true)}>保存并运行 <ArrowRight size={16}/></button></div>
        {error&&<p role="alert">{error}</p>}
      </fieldset>
    </section>
  </div>
}

type RunSelection = { contactId:string; start:string; end:string; mode:ResearchMode }
type RunSetup = {skill:ResearchSkill; previous?:ResearchReport; resume?:RunSelection}

function RunProgress({log}:{log:ReturnType<typeof readLogs>[number]}) {
  const batches=log.phase==='全文阅读'&&log.total>0
  return <div className="rs-run-progress" role="status">
    <div className="rs-row"><strong><LoaderCircle size={16}/> {log.phase}</strong>
      {batches&&<span>{number(log.done)} / {number(log.total)} 批</span>}
    </div>
    <progress aria-label="分析进度" max={Math.max(log.total,1)} value={batches?log.done:undefined}/>
    <p>{log.detail}</p>
    {log.estimate&&<p className="rs-work-estimate">开始前预估　{formatWorkEstimate(log.estimate)}</p>}
    {!!log.trace?.length&&<details><summary>查看调查记录 · {log.trace.length} 项</summary>
      <ol>{log.trace.map((item,i)=><li key={i}>{item}</li>)}</ol>
    </details>}
    {log.history.length>0&&<details><summary>查看已完成的步骤</summary><ol>{log.history.map((item,i)=><li key={i}>{item}</li>)}</ol></details>}
  </div>
}

function RunDialog({skill:source,archive,demo,close,onImport,previous,resume,onStarted,onComplete,onEdit,onRethink}:RunSetup & {
  archive:Archive;demo:boolean;close:()=>void;onImport:()=>void;onStarted:(selection:RunSelection,skill:ResearchSkill)=>void
  onComplete:(report:ResearchReport)=>void;onEdit?:(selection:RunSelection)=>void;onRethink:(selection:RunSelection)=>void
}) {
  const [style,setStyle]=useState<Style>(()=>effectiveSkill(source).style)
  const skill=useMemo(()=>effectiveSkill({...source,style}),[source,style])
  const behavior=skill.kind==='topic'&&skill.intent==='behavior'
  const friends=useMemo(()=>{
    const counts=new Map<string,number>()
    for(const m of archive.messages)if(!isSystemMessage(m))counts.set(m.contactId,(counts.get(m.contactId)??0)+1)
    return archive.contacts.filter(c=>c.kind==='private').map(c=>({...c,count:counts.get(c.id)??0}))
  },[archive])
  // Only an explicit choice or the original report can bind this run to a chat.
  const [contactId,setContact]=useState(resume?.contactId??previous?.contactId??'')
  const contact=friends.find(c=>c.id===contactId)
  const messages=useMemo(()=>archive.messages.filter(m=>m.contactId===contactId&&!isSystemMessage(m)).sort((a,b)=>a.at.localeCompare(b.at)),[archive,contactId])
  const first=messages[0]?.at.slice(0,10)??'', last=messages.at(-1)?.at.slice(0,10)??''
  const [range,setRange]=useState({start:resume?.start??previous?.start??first,end:resume?.end??previous?.end??last})
  const {start,end}=range
  const [mode,setMode]=useState<ResearchMode>(()=>{
    const next=resume?.mode??previous?.mode??(previous?previous.reviewed?'deep':'local':skill.kind==='topic'?'deep':'local')
    return behavior&&next==='local'?'deep':next
  })
  const [model,setModel]=useState<string>()
  const [background,setBackground]=useState<WritingPermission>()
  const [budget,setBudget]=useState(readBudget)
  const [error,setError]=useState('')
  const [pending,setPending]=useState<{name:string;total:number;readable:number}>()
  const log=useSyncExternalStore(subscribe,readLogs,readLogs)[0]
  const busy=!!pending||log?.status==='running'
  const rows=useMemo(()=>messages.filter(m=>m.at.slice(0,10)>=start&&m.at.slice(0,10)<=end),[messages,start,end])
  const stats=useMemo(()=>estimateResearch(skill,rows,mode,budget),[skill,rows,mode,budget])
  const ai=mode!=='local'
  const investigate=ai&&canInvestigate(skill)&&budget.rounds>0
  const explore=investigate&&skill.intent==='study'&&stats.batches>1
  const scopeReview=canInvestigate(skill)&&skill.intent==='study'&&stats.batches>1&&budget.scopeReview
  const tightBudget=ai&&(stats.minimumCalls>stats.maxCalls||stats.estimatedTokens>stats.maxTokens)
  const noTerms=!ai&&skill.kind==='topic'&&!skill.keywords.length
  const validRange=!!start&&!!end&&start<=end&&start>=first&&end<=last
  const blocked=!contact||!validRange||!rows.length||noTerms||(!ai&&behavior)||(ai&&(!model||!stats.readable||!!background?.loading))
  const open=useRef(true)
  useEffect(()=>{
    const controller=new AbortController()
    open.current=true
    void readModel(controller.signal).then(data=>setModel(data?.model??''),()=>{if(!controller.signal.aborted)setModel('')})
    return ()=>{open.current=false;controller.abort()}
  },[])
  function change(id:string) {
    setContact(id)
    const dates=archive.messages.filter(m=>m.contactId===id&&!isSystemMessage(m)).map(m=>m.at.slice(0,10)).sort()
    setRange({start:dates[0]??'',end:dates.at(-1)??''})
    setError('')
  }
  function preset(days:number) {
    if(!last)return
    const date=days?new Date(Date.parse(last)-(days-1)*86400000).toISOString().slice(0,10):first
    setRange({start:date<first?first:date,end:last})
    setError('')
  }
  async function run() {
    if (!contact||blocked||busy) return
    setPending({name:contact.name,total:stats.total,readable:stats.readable});setError('')
    onStarted({contactId,start,end,mode},skill)
    try {
      const report=await runResearch({contact,skill,start,end,messages:rows,mode,demo,budget,background:ai?background:undefined})
      if(open.current){onComplete(report);close();go('report',report.id)}
    }catch(e){if(open.current)setError(problem(e))}
    finally{if(open.current)setPending(undefined)}
  }
  if(!pending && log?.status==='running')return <Dialog title="已有研究正在进行" close={close}>
    <div className="rs-form"><p>当前任务完成后就能运行新方案。</p>
      {log.demo===demo&&<RunProgress log={log}/>}
      <div className="rs-actions"><button className="button" onClick={close}>关闭</button><a className="button" href="#settings/workflow-log">查看日志</a></div>
    </div>
  </Dialog>
  return <Dialog title={skill.name} close={close} variant="rs-run">
    {!friends.length?<div className="rs-form"><p>导入一段双人聊天后就能开始研究。</p><button className="button accent-button" onClick={()=>{close();onImport()}}>导入聊天</button></div>:
    <div className="rs-form">
      <div className="rs-run-lens">
        <div className="rs-row">
          <strong>{skill.kind==='topic'?intentNames[skill.intent]:kinds[skill.kind]}{skill.anchor&&' · '+skill.anchor}</strong>
          {skill.kind==='topic'&&!busy&&<button className="rs-link" title="用原始问题另建一份新方案" onClick={()=>onRethink({contactId,start,end,mode})}><RotateCw size={14}/>重新理解</button>}
        </div>
        <p>{skill.goal}</p>
        {skill.kind==='topic'&&<div className="rs-tags">{skill.dimensions.map(d=><span key={d.name}>{d.name}</span>)}</div>}
      </div>
      <details className="rs-method rs-questions">
        <summary><span>研究方案</span><small>{skill.questions.length} 个问题{skill.kind==='topic'&&' · '+skill.dimensions.length+' 个维度 · '+focusLabels[skill.focus]+' · '+(ai?groupLabels[skill.grouping]:'按消息检索')}</small></summary>
        {skill.background&&<p>{skill.background}</p>}
        {skill.narrative&&<p>{skill.narrative}</p>}
        <ol>{skill.questions.map((q,i)=><li key={i}>{q}</li>)}</ol>
        {skill.kind==='topic'&&!!skill.dimensions?.length&&<dl>{skill.dimensions.map(d=><div key={d.name}><dt>{d.name}</dt><dd>{d.rule}</dd></div>)}</dl>}
        <p>{skill.instructions}</p>
        {!!skill.keywords.length&&<p><strong>检索词</strong>　{skill.keywords.join('、')}</p>}
        {!!skill.exclusions.length&&<p><strong>排除词</strong>　{skill.exclusions.join('、')}</p>}
        {onEdit&&!busy&&<button type="button" className="rs-link" onClick={()=>onEdit({contactId,start,end,mode})}><PenLine size={14}/>编辑方案</button>}
      </details>
      <fieldset disabled={busy}>
        <label>选择好友<div className="rs-contact">{contact&&<Avatar contact={contact} size={34}/>}<select aria-label="选择好友" required value={contactId} onChange={e=>change(e.target.value)}>
          {!contact&&<option value={contactId} disabled>{contactId?(previous?.contactName??'原好友')+'不在当前档案中，请重新选择':'请选择一位好友'}</option>}
          {friends.map(c=><option key={c.id} value={c.id}>{c.name}　·　{number(c.count)} 条</option>)}
        </select></div></label>
        {contact&&<>
        <div className="rs-date">
          <div className="rs-row"><strong>分析范围</strong><div className="rs-presets">{[30,90,0].map(days=><button key={days} disabled={!last} type="button" onClick={()=>preset(days)}>{days?'近 '+days+' 天':'全部'}</button>)}</div></div>
          <div className="rs-form-grid"><input aria-label="开始日期" type="date" value={start} min={first} max={last} onChange={e=>{setRange({...range,start:e.target.value});setError('')}}/><input aria-label="结束日期" type="date" value={end} min={first} max={last} onChange={e=>{setRange({...range,end:e.target.value});setError('')}}/></div>
        </div>
        <div>
          <div id="rs-mode-label">分析方式</div>
          <div className="rs-modes" role="group" aria-labelledby="rs-mode-label">{modeNames.map(key=>{
            const {name,hint,icon:Icon}=analysisModes[key]
            const unavailable=key==='local'&&behavior
            return <button type="button" key={key} disabled={unavailable} aria-label={name} aria-pressed={mode===key} onClick={()=>{setMode(key);setError('')}}>
              <Icon size={19}/><span><b>{name}</b><small>{unavailable?'类比需读全文':hint}</small></span>{mode===key&&<Check size={14}/>}
            </button>
          })}</div>
        </div>
        {ai&&<div className="rs-run-style"><StyleSelect style={style} label="本次文风" onChange={next=>{setStyle(next);setError('')}}/></div>}
        {!first||!validRange||!rows.length?<p role="alert">{!first?'这位好友还没有可用的消息，请选择其他好友。':!validRange?'请选择聊天记录内有效的起止日期。':'这段时间没有聊天，请换个范围。'}</p>:
          <div className="rs-estimate" aria-live="polite">
            <div className="rs-scope"><strong>{contact.name}</strong><span>{start} 至 {end}</span></div>
            {previous&&previous.contactId!==contactId&&<p className="rs-scope-change">上一份报告分析的是「{previous.contactName}」。本次将分析「{contact.name}」，原报告会保留。</p>}
            {previous&&previous.contactId===contactId&&previous.start===start&&previous.end===end&&previous.messageCount!==stats.total&&
              <p className="rs-scope-change">同一日期范围内，上次有 {number(previous.messageCount)} 条消息，本次有 {number(stats.total)} 条。新报告将使用当前档案。</p>}
            <div className="rs-counts">
              <div><small>非系统消息</small><strong>{number(stats.total)}</strong></div>
              <div><small>{ai?'全文阅读':'可读文字'}</small><strong>{number(stats.readable)}</strong></div>
              <div><small>{ai?'阅读批次':skill.kind==='topic'?'检索词命中':'规则候选'}</small><strong>{number(ai?stats.batches:stats.keywordHits)}</strong></div>
              <div><small>基础请求估计</small><strong>{stats.minimumCalls!==stats.calls&&number(stats.minimumCalls)+'–'}{number(stats.calls)} 次</strong></div>
            </div>
            {(!ai||!!stats.readable)&&<p className="rs-work-estimate">{formatWorkEstimate(stats.estimate)}</p>}
            {ai?<div className="rs-estimate-text">
              {!stats.readable?<p>这段记录没有可阅读的文字，请换个日期范围。</p>:
                model===undefined?<p>正在读取模型设置…</p>:!model?<p>请先在<a href="#settings">设置</a>配置文本模型{!behavior&&(skill.kind!=='topic'||skill.keywords.length>0)&&'，或选择快速分析'}。</p>:
                <p>将向 <strong>{model}</strong> 发送双方在选区内的全部可读文字、时间和发言角色。{stats.total>stats.readable&&<>跳过 {number(stats.total-stats.readable)} 条空白或媒体占位。</>}{skill.kind==='topic'&&!!skill.keywords.length&&<>检索词命中 {number(stats.keywordHits)} 条，未命中的也会阅读。</>}</p>}
              {explore&&<p><strong>专题调查</strong> · 先抽读不同日期的对话，规划 1 次。读完全文后，最多并行查证 {Math.min(budget.chapters,6)} 个专题。各步骤共用请求和输入预算，并发受设置限制。</p>}
              {scopeReview&&<p><strong>核对主题</strong> · 结合前后文排除同名作品等无关内容。每次最多核对 100 条，实际分批取决于上下文长度。上方用量已粗估此步骤。</p>}
              {!!model&&stats.readable>0&&<p>{investigate?'写作前，模型可在选区内补查最多 '+budget.rounds+' 轮原话，整理出最多 '+budget.chapters+' 章。':'整理好材料后直接撰写全文。'}{investigate&&budget.sectionWriting&&'有多个章节时可分章写作。'}{budget.edit&&'预算允许时，独立审稿会核对事实、检查是否切题并润色。'}</p>}
              {mode==='paper'&&<p className="rs-literature">{budget.literature?<>仅向 Crossref 提交检索词 <span lang="en">{skill.literature}</span>，不发送聊天原文。</>:'已关闭在线文献检索，本次只使用内置方法参考。'}</p>}
              {tightBudget&&<p role="alert">如果没有可复用的批次，当前预算可能无法读完并生成正文。可在下方调高预算，或按当前预算分次续跑。</p>}
              {!tightBudget&&(stats.calls>stats.maxCalls||stats.estimate.inputTokens>stats.maxTokens)&&<p>按全部步骤估算，可能超过当前预算。实际执行仍受下方预算限制，部分步骤可能跳过或中断。</p>}
              {!tightBudget&&scopeReview&&stats.minimumCalls>=stats.maxCalls&&<p role="alert">首次运行时，当前请求上限仅够全文阅读和一次写作，可能没有余量核对主题。模型请求不会超过总预算。</p>}
              {!!model&&stats.readable>0&&<details><summary>查看用量估算和费用说明</summary>
                <p>原文共 {number(stats.characters)} 字符，含相邻上下文的聊天输入约 {number(stats.estimatedTokens)} Token。上方总量按首次完整运行估算，包含提示词、启用的抽读、主题核对、补查、写作和模型输出。未计入文献检索和重试。复用已读批次可能缩短耗时，费用以服务商账单为准。</p>
                <p>写作会用到事件摘要和部分聊天原话。达到预算上限后会保留已读批次。若仅正文未完成，可在「我的研究」打开底稿，只重试写作。</p>
              </details>}
            </div>:<div className="rs-estimate-text">
              {noTerms?<p>本机主题统计需要检索词。{onEdit&&<button className="rs-link" onClick={()=>onEdit({contactId,start,end,mode})}>编辑方案</button>} 也可以直接切换到深度分析。</p>:
                <p>使用本机规则{skill.kind==='topic'?'匹配检索词':'统计'}，聊天保留在本机。{skill.kind==='topic'&&'需要识别省略、玩笑和转述时，可以选择深度分析。'}</p>}
            </div>}
          </div>}
        {ai&&contact&&validRange&&!!rows.length&&supportsBackground(skill)&&
          <PortraitHints key={JSON.stringify([demo,contactId,start,end,mode,skill.id,skill.version,skill.goal])} contact={contact} messages={messages}
            skill={skill} start={start} end={end} demo={demo} onChange={setBackground}/>}
        {ai&&<details className="rs-method rs-budget">
          <summary>研究预算<small>最多 {number(stats.maxCalls)} 次请求 · 约 {number(stats.maxTokens)} 输入 tokens</small></summary>
          <ResearchOptions onSave={setBudget}/>
        </details>}
        </>}
      </fieldset>
      {log?.status==='running'&&<RunProgress log={log}/>}
      {error&&<p role="alert">{error}</p>}
      <div className="rs-actions">
        {(pending||contact&&validRange&&!!rows.length)&&<div className="rs-confirm-scope">
          <strong>{pending?.name??contact?.name} · {number(pending?.total??stats.total)} 条</strong><small>{start} 至 {end}</small>
          {ai&&model&&stats.readable>0&&<small>全文 {number(pending?.readable??stats.readable)} 条 · {model}</small>}
        </div>}
        {busy?<><button className="button" onClick={()=>cancelRun(log?.id)}>停止分析</button><button className="button" onClick={close}>在本页后台运行</button></>:
        <><button className="button" onClick={close}>取消</button><button className="button accent-button" disabled={blocked} onClick={()=>void run()}>{error?'重试分析':'生成研究报告'} <ArrowRight size={16}/></button></>}</div>
    </div>}
  </Dialog>
}

function EditReport({report,save,close}:{report:ResearchReport; save:(r:ResearchReport)=>Promise<void>; close:()=>void}) {
  const [value,set]=useState(report)
  const [error,setError]=useState('')
  return <Dialog title="编辑报告" close={close}><form className="rs-form" onSubmit={e=>{
    e.preventDefault()
    if (!value.title.trim() || value.sections.some(s=>!s.heading.trim()||!s.paragraphs.some(p=>p.trim()))) {setError('请填写标题和各节正文。');return}
    void save(value).then(close,e=>setError(problem(e)))
  }}>
    {(report.edited||report.editFailed)&&<small>{report.edited?'这份正文已完成独立审稿。':'独立审稿未完成，保留通过核验的初稿。'}</small>}
    <label>论文标题<input required maxLength={90} value={value.title} onChange={e=>set({...value,title:e.target.value})}/></label>
    <label>摘要<textarea required maxLength={500} value={value.abstract} rows={3} onChange={e=>set({...value,abstract:e.target.value})}/></label>
    {value.sections.map((section,i)=><div key={i} className="rs-edit-section">
      <label>第 {i+1} 节<input required value={section.heading} maxLength={50} onChange={e=>set({...value,sections:value.sections.map((s,n)=>i===n?{...s,heading:e.target.value}:s)})}/></label>
      <textarea aria-label={'第 '+(i+1)+' 节正文'} required rows={5} value={section.paragraphs.join('\n')} onChange={e=>set({...value,sections:value.sections.map((s,n)=>i===n?{...s,paragraphs:e.target.value.split('\n')}:s)})}/>
    </div>)}
    <label>结语<textarea required rows={4} value={value.conclusion} onChange={e=>set({...value,conclusion:e.target.value})}/></label>
    <small>保存后重新分页。原话、图表和统计结果保持不变。</small>
    {error&&<p role="alert">{error}</p>}
    <div className="rs-actions"><button type="button" className="button" onClick={close}>取消</button><button className="button accent-button">保存修改</button></div>
  </form></Dialog>
}

export default function Research({archive,demo,tab,itemId,onOpenChat,onImport}:Props) {
  const [skills,setSkills]=useState<ResearchSkill[]>([])
  const [reports,setReports]=useState<ResearchReport[]>([])
  const [loading,setLoading]=useState(true)
  const [error,setError]=useState('')
  const [goal,setGoal]=useState('')
  const [autoDesign,setAutoDesign]=useState(false)
  const [newQuestion,setNewQuestion]=useState<{goal:string;selection:RunSelection}>()
  const [editSelection,setEditSelection]=useState<RunSelection>()
  const [rewriteStyle,setRewriteStyle]=useState<Style>()
  const [query,setQuery]=useState('')
  const [editing,setEditing]=useState(false)
  const [author,setAuthor]=useState(false)
  const [rewriteContext,setRewriteContext]=useState<WritingPermission>()
  const [writing,setWriting]=useState(false)
  const [searching,setSearching]=useState(false)
  const searchRequest=useRef<AbortController | undefined>(undefined)
  const [run,setRun]=useState<RunSetup>()
  const [retry,setRetry]=useState<RunSetup>()
  const [notice,setNotice]=useState('')
  const [deleting,setDeleting]=useState<{name:'skills'|'reports';id:string;title:string}>()
  const [revision,refresh]=useState(0)
  const input=useRef<HTMLInputElement>(null)
  const log=useSyncExternalStore(subscribe,readLogs,readLogs)[0]
  const snapshot=log?.report
  const gallery=[...builtinSkills,...skills]
  const active=useMemo(()=>{
    const report=reports.find(r=>r.id===itemId)
    return report?enrichReport(report,archive.messages):undefined
  },[reports,itemId,archive.messages])
  const rewriteContact=archive.contacts.find(c=>c.id===active?.contactId&&c.kind==='private')
  const draft=active&&draftReason(active)
  const reload=()=>refresh(n=>n+1)
  useEffect(()=>{
    let live=true
    Promise.all([all('skills'),all('reports')]).then(([s,r])=>{
      if(!live)return
      setSkills(s);setReports(r.filter(item=>item.demo===demo).sort((a,b)=>b.createdAt.localeCompare(a.createdAt)))
    }).catch(e=>{if(live)setError(problem(e))}).finally(()=>{if(live)setLoading(false)})
    return ()=>{live=false}
  },[demo,revision,snapshot,tab])
  useEffect(()=>{setEditing(false);setAuthor(false);setRewriteStyle(undefined);setQuery('');setError('');setNotice('')
    if(tab!=='create'||itemId) {setNewQuestion(undefined);setAutoDesign(false)}
    if(tab!=='create'||!itemId)setEditSelection(undefined)
  },[tab,itemId])
  useEffect(()=>{
    setSearching(false)
    return ()=>searchRequest.current?.abort()
  },[demo,tab,itemId])
  useEffect(()=>{setRetry(undefined);setRun(undefined);setEditSelection(undefined);setNewQuestion(undefined)},[demo])
  async function saveSkill(skill:ResearchSkill,execute:boolean) {
    await put('skills',skill.id,skill)
    setSkills(prev=>[skill,...prev.filter(s=>s.id!==skill.id)])
    setGoal('');go()
    if(execute)setRun({skill,resume:newQuestion?.selection??editSelection})
  }
  function rethink(skill:ResearchSkill,selection:RunSelection) {
    setRun(undefined)
    setNewQuestion({goal:skill.goal,selection})
    go('create')
  }
  async function saveReport(report:ResearchReport) {
    await put('reports',report.id,report)
    setReports(old=>[report,...old.filter(r=>r.id!==report.id)])
  }
  async function supplement(report:ResearchReport) {
    if(searching) return
    const controller=new AbortController()
    searchRequest.current=controller
    setSearching(true);setError('')
    setNotice('正在用通用研究词检索 Crossref，聊天内容不会发送给文献服务…')
    try {
      const fresh=await collectLiterature(report.skill,'paper',controller.signal)
      controller.signal.throwIfAborted()
      const {references,added}=supplementReferences(report.references,fresh.references)
      if(!added) {
        setNotice(fresh.references.some(r=>r.source==='crossref')?'已核对在线题录，原有书目已包含匹配结果。':fresh.note)
        return
      }
      const online=references.filter(r=>r.source==='crossref').length
      const literatureNote=online?'另列 '+online+' 条 Crossref 相关题录供延伸阅读。仅核对书目信息，未据此改写正文。':fresh.note
      await saveReport({...report,references,literatureNote})
      if(!controller.signal.aborted) setNotice('已补入 '+added+' 条文献，原有引用编号、正文和统计保持不变。')
    } catch(e) {
      if(!controller.signal.aborted){setNotice('');setError(problem(e))}
    } finally {if(!controller.signal.aborted)setSearching(false)}
  }
  async function regenerate(report:ResearchReport) {
    if(writing)return
    setWriting(true);setError('')
    try {
      const skill=rewriteStyle?{...report.skill,style:rewriteStyle}:report.skill
      const next=await rewriteResearch(report,skill,rewriteContext)
      setReports(old=>[next,...old.filter(r=>r.id!==next.id)])
      if(location.hash===route('report',report.id)){setAuthor(false);go('report',next.id)}
    } catch(e){setError(problem(e))}finally{setWriting(false)}
  }
  async function readFile(file:File) {
    try {
      if(file.size>96*1024)throw Error('方案文件过大，请使用小于 96 KB 的 Skill JSON。')
      const skill=importSkill(await file.text())
      await saveSkill(skill,false);setError('')
    }catch(e){setError(problem(e))}
  }
  const nav=<nav className="rs-tabs" aria-label="研究导航">{[['','Skill 广场'],['create','创建 Skill'],['reports','我的研究']].map(([id,name])=>
    <a key={id} href={route(id)} aria-current={(tab??'')===id?'page':undefined}>{name}{id==='reports'&&!!reports.length&&<sup>{reports.length}</sup>}</a>)}
    <input type="file" aria-label="导入 Skill 文件" hidden ref={input} accept=".json" onChange={e=>{const f=e.target.files?.[0];if(f)void readFile(f);e.target.value=''}}/>
    <button className="rs-link" onClick={()=>input.current?.click()}><Upload size={15}/>导入 Skill</button>
  </nav>
  const reportList=reports.filter(r=>[r.title,r.contactName,r.skill.name].join(' ').toLowerCase().includes(query.trim().toLowerCase()))
  const list=<div className="rs-report-list">
    {reportList.slice(0,tab==='reports'?undefined:3).map((r,i)=><article key={r.id}>
      <a href={route('report',r.id)}><div className="rs-mini" data-kind={r.skill.kind}><FileText size={23}/></div>
        <div><strong>{draftReason(r)&&<b className="rs-draft-tag">底稿</b>}{r.title}</strong><small>{r.contactName}　·　{r.skill.name}　·　{r.start} — {r.end}　·　{number(r.messageCount)} 条消息
          {r.coverage&&r.reviewed&&<>　·　已读 {number(r.coverage.reviewed)} 条{r.skill.kind==='topic'&&'　·　'+number(r.coverage.merged)+' 件事件'}</>}</small></div>
        <span>{reportLabel(r)} · {timestamp(r.createdAt)}</span><ChevronRight size={18}/></a>
      {tab==='reports'&&<button className="rs-icon" aria-label={'删除报告 '+(i+1)} title="删除报告" onClick={()=>setDeleting({name:'reports',id:r.id,title:r.title})}><Trash2 size={16}/></button>}
    </article>)}
  </div>
  return <div className={'workspace rs'+(tab==='report'?' rs-report':'')}>
    {tab!=='report'&&nav}
    {error&&!author&&<p role="alert">{error}</p>}
    {notice&&<p role="status" className="rs-progress">{notice}</p>}
    {log?.demo===demo&&!run&&log.status==='running'&&<div className="rs-progress" role="status"><LoaderCircle size={16}/><span>{log.name} · {log.phase}　{log.detail}</span><a href="#settings/workflow-log">查看日志</a><button className="rs-link" onClick={()=>cancelRun(log.id)}>停止</button></div>}
    {log?.demo===demo&&!run&&log.status==='partial'&&log.report&&tab!=='report'&&<div className="rs-progress" role="status">
      <span>{log.name} · {log.detail}</span><a href={route('report',log.report)}>查看底稿</a><a href="#settings/workflow-log">查看日志</a></div>}
    {log?.demo===demo&&!run&&(log.status==='failed'||log.status==='cancelled')&&<div className="rs-progress"><span>{log.name} · {log.detail}</span>
      <a href="#settings/workflow-log">查看日志</a>{retry&&retry.skill.name===log.name&&<button className="rs-link" onClick={()=>setRun(retry)}>重新打开方案</button>}</div>}
    {loading?<p role="status">正在打开研究库…</p>:tab==='report'?
      active?<><header className="rs-reader-bar">
        <a className="rs-link" href={route('reports')}><ArrowLeft size={17}/> 我的研究</a>
        <span>{active.skill.name} · {reportLabel(active)}</span>
        {active.mode==='paper'&&<button className="button" disabled={searching} onClick={()=>void supplement(active)}
          title={'仅向 Crossref 提交通用检索词 '+effectiveSkill(active.skill).literature}>
          <LibraryBig size={15}/>{searching?'正在检索…':'补查文献'}</button>}
        <button className="button" onClick={()=>setRun({skill:active.skill,previous:active})}><RotateCw size={15}/>重新分析</button>
        {!draft&&<button className="button" disabled={searching||log?.status==='running'} onClick={()=>{setError('');setAuthor(true)}}><Sparkles size={15}/>AI 重写</button>}
        {!draft&&<button className="button" disabled={searching} onClick={()=>setEditing(true)}><PenLine size={15}/>编辑报告</button>}
      </header>
        {active.skill.kind==='topic'&&<div className="rs-report-lens">
          <div><strong>{intentNames[effectiveSkill(active.skill).intent]}</strong>　{active.skill.goal}</div>
          <button className="rs-link" disabled={searching} title="用新问题重新设计一份方案，旧报告不变" onClick={()=>rethink(active.skill,{contactId:active.contactId,start:active.start,end:active.end,mode:active.mode??'deep'})}>
            <RotateCw size={14}/>重新理解</button>
        </div>}
        {active.editFailed&&<p role="status" className="rs-progress">独立审稿未完成，已保留通过核验的初稿。可用「AI 重写」另存新版本。</p>}
        {draft&&<div className="rs-progress rs-draft" role="alert">
          <span><strong>{draft==='insufficient'?'证据不足，未生成正文':'正文写作未完成'}</strong>
            {draftExplanation(active)}<small>取材和统计已保存在本机。当前仅供核对，不能导出。{draft==='writing'&&'重试写作会沿用这些材料。'}</small></span>
          <a href="#settings/workflow-log">查看日志</a>
          {draft==='writing'&&<button className="button accent-button" disabled={searching||log?.status==='running'} onClick={()=>{setError('');setAuthor(true)}}>只重试写作</button>}
        </div>}
        <Paper key={active.id} report={active} onOpenChat={id=>onOpenChat(active.contactId,id)}/>
        {editing&&<EditReport report={active} save={saveReport} close={()=>setEditing(false)}/>}
        {author&&<Dialog title={draft?'只重试写作':'用 AI 重写正文'} close={()=>setAuthor(false)}><div className="rs-form">
          <fieldset disabled={writing}><StyleSelect style={rewriteStyle??effectiveSkill(active.skill).style} onChange={setRewriteStyle} label="新版文风"/></fieldset>
          <div className="rs-scope"><strong>{active.contactName} · {number(active.messageCount)} 条</strong><span>{active.start} 至 {active.end}</span></div>
          <p>模型将收到已保存的研究问题、统计、方法、文献和写作材料，包含事件摘要与部分聊天原话。不会重新发送聊天全文。</p>
          {rewriteContact&&supportsBackground(active.skill)&&<PortraitHints key={JSON.stringify([active.id,demo])} contact={rewriteContact} messages={archive.messages}
            skill={active.skill} start={active.start} end={active.end} demo={demo} onChange={setRewriteContext} disabled={writing}/>}
          <small>写作按已保存的研究预算执行，可能产生调用费用。结果将单独保存，原版保留。要换研究角度，请用「重新理解」。</small>
          {error&&<p role="alert">{error}</p>}
          {writing&&log?.status==='running'&&<p role="status">{log.detail}</p>}
          <div className="rs-actions">{writing&&<button className="button" onClick={()=>cancelRun(log?.id)}>停止写作</button>}
            <button className="button accent-button" disabled={writing||log?.status==='running'||rewriteContext?.loading} onClick={()=>void regenerate(active)}>{writing?'正在写作…':draft?'只重试写作':'生成新版本'}</button></div></div></Dialog>}
      </>:<div className="rs-empty"><p>当前档案中找不到这份报告。</p><a href={route('reports')}>回到我的研究</a></div>
      :tab==='create'?<Creator key={itemId||'new'} initial={gallery.find(s=>s.id===itemId)} save={saveSkill} goal={newQuestion?.goal??goal} fresh={!!newQuestion}
        autoDesign={autoDesign} onDesignStarted={()=>setAutoDesign(false)} onBack={()=>go()}/>
      :tab==='reports'?<>
        <div className="rs-row rs-heading"><h2>我的研究</h2>
          <label className="rs-search"><Search size={16}/><input aria-label="搜索研究报告" value={query} onChange={e=>setQuery(e.target.value)} placeholder="搜索标题、好友或 Skill"/></label></div>
        {reportList.length?list:<div className="rs-empty"><BookOpen size={40} strokeWidth={1.4}/><h3>{query?'没找到匹配的研究':'这里会收藏你的第一篇研究'}</h3>
          {!query&&<a className="button" href={route()}>去选一个 Skill <ArrowRight size={16}/></a>}</div>}
        <p className="rs-fineprint">报告保存在当前浏览器。清理复核缓存会同时移除 Skill 分析和聊天助手的复核批次，后续复核可能重新请求模型。已保存的报告不受影响。
          <button className="rs-link" disabled={log?.status==='running'} onClick={()=>void clearReviewCache().then(()=>{setError('');setNotice('已清理本机复核缓存。')},e=>setError(problem(e)))}>清理复核缓存</button></p>
      </>:<>
        <div className="rs-hero">
          <div className="rs-hero-copy"><span className="rs-eyebrow"><span/> BETWEEN US　/　私人研究室</span>
            <h2>你想研究哪件小事？</h2>
            <p>从一段聊天里，写一篇关于你们的论文。</p>
            <form onSubmit={e=>{e.preventDefault();setAutoDesign(!!goal.trim());go('create')}}><input aria-label="想研究的问题" maxLength={600} value={goal} onChange={e=>setGoal(e.target.value)} placeholder="比如，我的舍友是不是奶龙？"/>
              <button type="submit"><Sparkles size={16}/>{goal.trim()?'AI 生成方案':'创建 Skill'}</button></form>
            <small className="rs-hero-note">生成方案只向文本模型提交问题，此时不读取聊天。</small>
          </div><img src={publicAsset('/art/research-notebook.png')} alt="" /></div>
        <div className="rs-row rs-heading"><h2>选择一个研究课题</h2><a href={route('create')} className="rs-link"><Plus size={16}/>自定义方案</a></div>
        <div className="rs-gallery">{gallery.map((skill,i)=><SkillCard key={skill.id} skill={skill} index={i} run={()=>setRun({skill})} edit={()=>go('create',skill.id)} deleteSkill={()=>setDeleting({name:'skills',id:skill.id,title:skill.name})}/>)}</div>
        {!!reports.length&&<><div className="rs-row rs-heading"><h2>最近的研究</h2><a href={route('reports')} className="rs-link">查看全部 <ChevronRight size={16}/></a></div>{list}</>}
      </>}
    {run&&<RunDialog {...run} archive={archive} demo={demo} onImport={onImport} close={()=>setRun(undefined)}
      onEdit={gallery.some(s=>s.id===run.skill.id&&s.version===run.skill.version)?selection=>{setEditSelection(selection);setRun(undefined);go('create',run.skill.id)}:undefined}
      onComplete={report=>setReports(old=>[report,...old.filter(r=>r.id!==report.id)])}
      onRethink={selection=>rethink(run.skill,selection)}
      onStarted={(selection,skill)=>setRetry({skill,resume:selection})}/>}
    {deleting&&<Dialog title={deleting.name==='reports'?'删除本机报告':'删除自建方案'} close={()=>setDeleting(undefined)}>
      <div className="rs-form"><p>确认删除《{deleting.title}》？此操作不会删除聊天记录{deleting.name==='skills'?'和已生成的报告':''}。</p>
        <div className="rs-actions"><button className="button" onClick={()=>setDeleting(undefined)}>取消</button>
          <button className="button accent-button" onClick={()=>void remove(deleting.name,deleting.id).then(()=>{
            if(deleting.name==='reports') unlinkReport(deleting.id)
            setDeleting(undefined);reload()
          },e=>setError(problem(e)))}>确认删除</button>
        </div></div></Dialog>}
  </div>
}
