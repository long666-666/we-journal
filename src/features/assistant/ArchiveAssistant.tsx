import { useEffect, useMemo, useRef, useState } from 'react'
import { BookOpen, ChevronRight, Heart, ListChecks, MessagesSquare, Send, Sparkles, Square, Trash2 } from 'lucide-react'
import { Avatar } from '../overview/Overview'
import { publicAsset } from '../../domain/publicAsset'
import { analysisFingerprint, analysisMessages, demoContactEvents, findContactAnalysis, requestContactAnalysis,
  type ContactAnalysis, type ContactEvent, type DateRange } from '../../domain/contactEvents'
import { localQuestion, localAnswer, prepareRows, scoreReview, selectContext, type ReviewEvent } from '../../domain/archiveAssistant'
import { profiles, reviewPlan, runReview, type Profile } from '../../domain/assistantReview'
import { assistantRequest } from '../../domain/research/runner'
import { estimateSelection } from '../../domain/journalEstimate'
import { estimateWork, formatWorkEstimate, type WorkEstimate } from '../../domain/workEstimate'
import { setWorkflowStep, startWorkflow } from '../../domain/workflowLog'
import type { Archive, Contact, Message } from '../../domain/types'
import AffinityResult from './AffinityResult'
import './assistant.css'

type Props = {
  archive:Archive; demo:boolean; selectedId?:string; tab?:string
  onSelect:(id:string,tab?:string)=>void
  onAnalysis:(id:string,result:ContactAnalysis)=>boolean
  onOpenChat:(contactId:string,messageId:string)=>void
  onImport:()=>void
}
type Turn = {question:string; answer:string; sourceIds:string[]; coverage:string}
type Session = {turns:Turn[]; review?:ReviewEvent[]; stories?:ContactEvent[]; draft:string; pins:string[]; local?:boolean; localIndex?:number; aiIndex?:number}
type Selection = {range:DateRange; profile:Profile}
const choices = new Map<string,Selection>()
const sessions = new Map<string,Session>()
const fmt = new Intl.NumberFormat('zh-CN')
const presets = [7,30,90,0]
const tabs = [{id:'ask',name:'问聊天',icon:MessagesSquare},{id:'stories',name:'整理事件',icon:ListChecks},{id:'affinity',name:'双向好感度',icon:Heart}]
const starters = ['帮我整理这段时间最值得记住的事。','我们提过哪些计划？后来怎么样了？','谁更常开聊？','我们各发了多少条消息？']
const statuses = {discussed:'提过计划', postponed:'后来延期', happened:'已经发生', unclear:'还不确定'}
const label = {self:'我',other:'对方'}

function recent(range:DateRange, days:number) {
  if (!days || !range.end) return range
  const start = new Date(Date.parse(range.end) - (days - 1) * 86400000).toISOString().slice(0,10)
  return {start:start < range.start ? range.start : start,end:range.end}
}

export default function ArchiveAssistant(props:Props) {
  const {archive,selectedId,demo,onImport} = props
  const friends = useMemo(()=>archive.contacts.filter(c=>c.kind==='private'),[archive.contacts])
  const contact = selectedId ? friends.find(c=>c.id===selectedId) : friends[0]
  if (!contact) return <section className="workspace"><div className="panel empty-state">
    <p>{selectedId ? '没有找到这位好友的私聊档案。' : '导入一份私聊档案，就可以整理你们的聊天了。'}</p>
    {friends.length ? <a href="#assistant" className="button">选择其他好友</a> :
      <button className="button" onClick={onImport}>导入聊天</button>}
  </div></section>
  const owner = JSON.stringify([demo,contact.id])
  return <FriendWorkspace key={owner} {...props} owner={owner} contact={contact} friends={friends} />
}

function FriendWorkspace(props:Props & {owner:string; contact:Contact; friends:Contact[]}) {
  const {owner,contact,friends,archive,tab,onSelect} = props
  const messages = useMemo(()=>archive.messages.filter(m=>m.contactId===contact.id)
    .sort((a,b)=>a.at.localeCompare(b.at)),[archive.messages,contact.id])
  const available = {start:messages[0]?.at.slice(0,10) ?? '',end:messages.at(-1)?.at.slice(0,10) ?? ''}
  const [choice,setChoice] = useState<Selection>(()=>choices.get(owner) ??
    {range:recent(available,props.demo?0:30),profile:'general'})
  const [busy,setBusy] = useState(false)
  function change(next:Partial<Selection>) {
    const value = {...choice,...next}
    choices.set(owner,value)
    setChoice(value)
  }
  const {range,profile} = choice
  const valid = !!range.start && !!range.end && range.start<=range.end && range.start>=available.start && range.end<=available.end
  const selected = useMemo(()=>valid ? analysisMessages(messages,range) : [],[valid,messages,range])
  const prepared = useMemo(()=>prepareRows(selected),[selected])
  const scope = useMemo(()=>JSON.stringify([owner,range.start,range.end,profile,analysisFingerprint(selected)]),[owner,range,profile,selected])
  const mode = tabs.find(t=>t.id===tab)?.id ?? 'ask'
  return <section className="workspace assistant-workspace">
    <aside className="panel as-filter">
      <div className="as-person"><Avatar contact={contact} size={44}/>
        <select aria-label="选择私聊好友" disabled={busy} value={contact.id} onChange={e=>onSelect(e.target.value,mode)}>
          {friends.map(c=><option value={c.id} key={c.id}>{c.name}</option>)}
        </select>
      </div>
      <label>相处场景<select value={profile} disabled={busy} onChange={e=>change({profile:e.target.value as Profile})}>
        {Object.entries(profiles).map(([id,name])=><option key={id} value={id}>{name}</option>)}
      </select></label>
      <fieldset disabled={busy || !available.end}>
        <legend>聊天范围</legend>
        <div className="as-presets">{presets.map(n=>{
          const next=recent(available,n)
          const active=next.start===range.start && range.end===next.end && (n===0 || next.start!==available.start)
          return <button key={n} aria-pressed={active} onClick={()=>change({range:next})}>{n ? n+' 天' : '全部'}</button>
        })}</div>
        <div className="as-dates">{(['start','end'] as const).map(k=><label key={k}>
          <span>{k==='start'?'从':'到'}</span><input aria-label={k==='start'?'开始日期':'结束日期'} type="date" min={available.start} max={available.end}
            value={range[k]} onChange={e=>change({range:{...range,[k]:e.target.value}})}/>
        </label>)}</div>
      </fieldset>
      <p className="as-stat">{fmt.format(prepared.rows.length)} 条可读消息</p>
      <p className="as-muted">快捷日期从最后一条消息往前算。AI 不读取语音和图片内容。</p>
      {busy ? <p className="as-muted">请留在此页。切换页面会停止当前任务，已发出的请求仍可能计费。</p> :
        <div className="as-links"><a href={'#contact/'+encodeURIComponent(contact.id)}>好友档案</a>
          <a href={'#journal/'+encodeURIComponent(contact.id)}><BookOpen size={15}/>回忆册</a></div>}
    </aside>
    <div className="panel as-sheet">
      <div className="as-tabs" role="group" aria-label="助手功能">{tabs.map(({id,name,icon:Icon})=>
        <button key={id} aria-pressed={mode===id} disabled={busy} onClick={()=>onSelect(contact.id,id)}><Icon size={17}/>{name}</button>)}</div>
      {!prepared.rows.length ? <p className="empty-state">{valid || !available.start ? '这段时间没有可读文字，请换一个范围。' : '请检查日期是否在聊天范围内，且开始日期不晚于结束日期。'}</p> :
        <Conversation key={scope} {...props} scope={scope} messages={selected} prepared={prepared}
          mode={mode} choice={choice} setBusy={setBusy}/>}
    </div>
  </section>
}

type ConversationProps = Props & {scope:string;contact:Contact;messages:Message[];prepared:ReturnType<typeof prepareRows>
  mode:string;choice:Selection;setBusy:(busy:boolean)=>void}

function Conversation({contact,demo,scope,messages,prepared,mode,choice,onSelect,onAnalysis,onOpenChat,setBusy}:ConversationProps) {
  const {profile,range} = choice
  const {rows,sourceIds,clipped} = prepared
  const [session,setSession] = useState<Session>(()=>sessions.get(scope) ?? {turns:[],draft:'',pins:[]})
  const [progress,setProgress] = useState('')
  const [error,setError] = useState('')
  const [notice,setNotice] = useState('')
  const controller = useRef<AbortController|null>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  const thread = useRef<HTMLDivElement>(null)
  const busy = !!progress
  const {turns,draft,pins,review} = session
  const byId = useMemo(()=>new Map(messages.map(m=>[m.id,m])),[messages])
  const aliases = useMemo(()=>new Map([...sourceIds].map(([id,real])=>[real,id])),[sourceIds])
  const counts = useMemo(()=>{
    const self=rows.filter(m=>m.sender==='self').length
    return {self,other:rows.length-self,days:new Set(rows.map(m=>m.day)).size}
  },[rows])
  const savedStories = useMemo(()=>demo ? contact.id==='ayuan' ? demoContactEvents.filter(e=>
    e.sourceIds.every(id=>byId.has(id))) : undefined : findContactAnalysis(contact.id,range,messages)?.events,
    [contact.id,demo,range,messages,byId])
  const stories = session.stories ?? (savedStories?.length ? savedStories : undefined)
  const plan = useMemo(()=>mode==='affinity'?reviewPlan(rows,profile,clipped):undefined,[rows,profile,clipped,mode])
  const storyEstimate = useMemo(()=>mode==='stories'?estimateSelection(messages,true):undefined,[mode,messages])
  const showAI = review!==undefined && !session.local
  useEffect(()=>()=>{controller.current?.abort(); controller.current=null; setBusy(false)},[setBusy])
  useEffect(()=>{setError(''); setNotice('')},[mode])
  useEffect(()=>{
    if (mode==='ask' && thread.current) thread.current.scrollTop=thread.current.scrollHeight
  },[mode,turns.length,progress])
  function save(patch:Partial<Session>) {
    const next={...session,...patch}
    sessions.delete(scope)
    sessions.set(scope,next)
    if (sessions.size>12) sessions.delete(sessions.keys().next().value!)
    setSession(next)
  }
  function open(id:string) {onOpenChat(contact.id,id)}
  function prompt(question:string,ids:string[]=[]) {
    if (controller.current) return
    save({draft:question,pins:ids})
    if (mode!=='ask') onSelect(contact.id,'ask')
    else field.current?.focus()
  }
  function quotes(ids:string[]) {
    const list=ids.flatMap(id=>byId.get(id)??[])
    if (!list.length) return null
    return <details className="as-quotes"><summary>查看 {list.length} 条原话</summary>
      {list.map(m=><button key={m.id} onClick={()=>open(m.id)} disabled={busy}><span>
        <small>{m.at.slice(0,16).replace('T',' ')}　{label[m.sender]}</small>{m.text}</span><ChevronRight size={16}/></button>)}
    </details>
  }
  async function run(name:string,estimate:WorkEstimate,action:(signal:AbortSignal,update:(status:string)=>void)=>Promise<string>) {
    if (controller.current) return
    const task = new AbortController()
    controller.current=task
    setBusy(true)
    setError(''); setNotice('')
    const id=startWorkflow({contactId:contact.id,bookTitle:'聊天助手 · '+name,range,estimate})
    for (const step of ['prompt','image','layout'] as const) setWorkflowStep(id,step,'skipped','仅整理文字。')
    const update=(status:string)=>{
      if(task.signal.aborted) return
      setProgress(status)
      setWorkflowStep(id,'analysis','running',status)
    }
    update('正在'+name+'…')
    try {
      const done=await action(task.signal,update)
      task.signal.throwIfAborted()
      setWorkflowStep(id,'analysis','done',done)
      setNotice(done)
    } catch (err) {
      const detail=task.signal.aborted?'已停止，已提交的请求仍可能计费。':err instanceof Error ? err.message : '处理失败，请重试。'
      setWorkflowStep(id,'analysis',task.signal.aborted?'skipped':'failed',detail)
      if(!task.signal.aborted) setError(detail)
    } finally {
      if (controller.current===task) {
        controller.current=null
        setBusy(false); setProgress('')
      }
    }
  }

  function ask() {
    const question=draft.trim()
    if (!question || busy) return
    const append=(turn:Turn)=>save({turns:[...turns,turn].slice(-20),draft:'',pins:[]})
    const kind=localQuestion(question)
    if (kind) {
      setError('');setNotice('')
      append({question,...localAnswer(kind,messages)})
      return
    }
    const context=selectContext(rows,question,turns.at(-1)?.question,pins)
    const partial=!!clipped || context.length<rows.length
    const history=turns.slice(-3).map(({question,answer})=>({question,answer}))
    const scores=review && /好感|评分|互动分|分数|依据|维度/.test(question) ? JSON.stringify({
      口径:'四维顺序为自愿交往、个人重视、投入维系、理解回应，按事件日均等权汇总，对数展示。null 为依据不足。',
      self:scoreReview(review,'self'), other:scoreReview(review,'other'),
    }) : undefined
    const body={question,history,profile,counts,scores,messages:context,partial}
    const estimate=estimateWork({kind:'research',requests:1,inputChars:JSON.stringify(body).length,extraInputPerRequest:1000,outputPerRequest:600})
    void run('查找聊天',estimate,async(signal,update)=>{
      const coverage='参考 '+context.length+' / '+rows.length+' 条可读消息'+(partial?'，仅依据选段':'')
      update('正在回答 · '+coverage)
      const result=await assistantRequest<{answer:string;sourceIds:string[]}>('assistant',body,signal)
      signal.throwIfAborted()
      append({question,answer:result.answer,sourceIds:result.sourceIds.map(id=>sourceIds.get(id)!),coverage})
      return '已回答，'+coverage+'。'
    })
  }
  function organize() {
    if(!storyEstimate) return
    void run('整理事件',storyEstimate,async signal=>{
      const result=await requestContactAnalysis(contact,messages,range,signal)
      signal.throwIfAborted()
      save({stories:result.events})
      const saved=!demo && onAnalysis(contact.id,result)
      return '整理出 '+result.events.length+' 件事。'+(saved?'已同步到好友档案和回忆册选材。':'仅保留在本次会话中。')
    })
  }
  function analyze() {
    if(!plan) return
    void run('复核双向好感度',plan.estimate,async(signal,update)=>{
      const result=await runReview(plan,scope,signal,(done,reused)=>update('已核对 '+done+' / '+plan.inputs.length+' 批，复用 '+reused+' 批。'))
      signal.throwIfAborted()
      save({review:result.events,local:false})
      return '复核完成，找到 '+result.events.length+' 件有依据的互动。'+(result.reused?'复用 '+result.reused+' 批。':'')+
        (result.unsaved?'部分结果仅保留在本次会话中。':'')
    })
  }
  const feedback=<div aria-live="polite" className="as-feedback">
    {progress && <div className="as-progress" role="status"><span>{progress}</span>
      <button className="button" onClick={()=>controller.current?.abort()}><Square size={12}/>停止</button></div>}
    {error && <p role="alert">{error} <a href="#settings">模型设置</a></p>}
    {notice && mode!=='ask' && <p>{notice}</p>}
  </div>
  return <div className="as-content">
    {mode==='ask' && <>
      <div className="as-thread" ref={thread}>
        {!turns.length && <div className="as-intro">
          <img src={publicAsset('/art/research-notebook.png')} alt=""/>
          <h2>想翻翻和{contact.name}的哪段聊天？</h2>
          <p>问一件具体的事，或从下面的问题开始。</p>
          <div className="as-suggestions">{starters.map(q=><button key={q} disabled={busy} onClick={()=>prompt(q)}>{q}</button>)}</div>
        </div>}
        {turns.map((turn,index)=><article key={index} className="as-turn">
          <p className="as-question">{turn.question}</p><p className="as-answer">{turn.answer}</p>
          <small>{turn.coverage}</small>{quotes(turn.sourceIds)}
        </article>)}
      </div>
      {feedback}
      <form className="as-form" onSubmit={e=>{e.preventDefault();ask()}}>
        {pins.length>0 && <span className="as-pins">已关联 {pins.length} 条原话 <button type="button" onClick={()=>save({pins:[]})}>取消关联</button></span>}
        <textarea ref={field} rows={2} maxLength={500} aria-label="问聊天助手" value={draft} disabled={busy}
          placeholder="例如，那次说去青岛，后来有下文吗？"
          onChange={e=>save({draft:e.target.value,pins:e.target.value.trim()?pins:[]})}
          onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();ask()}}}/>
        <div><small>{draft.length} / 500{draft.trim() ? localQuestion(draft) ? '　仅本机统计' : '　将发送给文本模型' : ''}</small>
          <button className="icon-button" type="button" aria-label="清空当前对话" title="清空当前对话" disabled={busy||(!turns.length&&!draft)}
            onClick={()=>{save({turns:[],pins:[],draft:''});setError('')}}><Trash2 size={16}/></button>
          <button className="button accent-button" type="submit" disabled={!draft.trim()||busy}><Send size={15}/>发送</button>
        </div>
      </form>
      <p className="as-muted">消息数和开聊次数在本机计算。其他问题会把相关片段和最近三轮问答发给<a href="#settings">已配置的模型</a>，可能计费。每次最多参考 500 条、2 万字{clipped?'，有 '+clipped+' 条长消息只取开头':''}。</p>
    </>}
    {mode==='stories' && <>
      <h2>我们之间的事</h2>
      <p className="as-muted">AI 会分批整理所选时段的聊天，保留每件事的原话。整理结果可在好友档案和回忆册里接着用。</p>
      <div className="as-action"><div><small>将选区内的聊天发给文本模型，可能计费。</small>
        {storyEstimate && <small>{formatWorkEstimate(storyEstimate)}</small>}</div>
        <button className="button accent-button" onClick={organize} disabled={busy}><Sparkles size={16}/>{stories?'重新整理':'AI 整理事件'}</button></div>
      {feedback}
      {demo && stories && !session.stories && <p className="as-muted">以下是演示档案中预先整理好的事件。</p>}
      {stories?.map(story=><article className="as-story" key={story.id}>
        <small>{byId.get(story.sourceIds[0])?.at.slice(0,10)}　{statuses[story.status]}</small>
        <h3>{story.title}</h3><p>{story.summary}</p>{quotes(story.sourceIds)}
        <button className="profile-text-action" disabled={busy} onClick={()=>prompt('帮我梳理「'+story.title.slice(0,150)+'」的经过，后来怎么样了？',
          story.sourceIds.flatMap(id=>aliases.get(id)??[]))}>追问这件事 <ChevronRight size={15}/></button>
      </article>)}
      {stories?.length===0 && <p className="as-muted">这段时间没找到能核对原话的事件。</p>}
    </>}
    {mode==='affinity' && <>
      <h2>我和{contact.name}的双向好感度</h2>
      <p className="as-muted">分数描述聊天里看得见的互动，不能推断对方的真实感情。手记好感度保持不变。</p>
      <div className="as-action"><div><small>AI 复核会将 {fmt.format(rows.length)} 条可读消息分 {plan?.inputs.length} 批发送给文本模型，可能计费。{clipped ? clipped+' 条长消息只取开头。':''}</small>
        {plan && <small>未命中缓存时，{formatWorkEstimate(plan.estimate)}</small>}</div>
        {review ? <button className="button" disabled={busy} onClick={()=>save({local:showAI})}>{showAI?'查看本地统计':'查看 AI 复核'}</button> :
          <button className="button accent-button" onClick={analyze} disabled={busy}><Sparkles size={16}/>AI 复核</button>}
      </div>
      {feedback}
      <AffinityResult messages={messages} events={showAI?review:undefined} sourceIds={sourceIds} onOpenChat={open} onAsk={prompt}
        busy={busy} index={(showAI ? session.aiIndex : session.localIndex) ?? 0}
        onChoose={index=>save(showAI ? {aiIndex:index} : {localIndex:index})}/>
    </>}
  </div>
}
