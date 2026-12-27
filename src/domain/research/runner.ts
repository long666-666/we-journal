import { buildStudy } from './events'
import { buildLayout, defaultFigures } from './layout'
import { writingBrief } from './materials'
import { approvedBackground, supportsBackground, type WritingPermission } from './portraitHints'
import { canInvestigate, investigate, type InquiryAnswer } from './investigate'
import { discover } from './discovery'
import { StudyMeter, inputEstimate, readBudget, type ResearchBudget } from './budget'
import { reviewScope, type ScopeResponse } from './scope'
import { checkSkill, effectiveSkill } from './skills'
import { collectLiterature } from './literature'
import { readAll, planReading, type ReadingPlan } from './reading'
import { combineEstimates, estimateWork, recordWorkSample, type WorkEstimate } from '../workEstimate'
import { get, put, getLeads, saveLeads } from './store'
import { draftExplanation, draftReason } from './reportState'
import { isSystemMessage, hasChatText } from '../editorialMessages'
import type { Message, Contact } from '../types'
import type { ResearchLead, ResearchResult, ResearchSkill, ResearchReport, ResearchMode, ResearchCoverage, Extraction, StudyGraphic } from './types'

export type RunOptions = { budget?:ResearchBudget; skill: ResearchSkill; contact: Contact; messages: Message[]; start: string; end: string; ai?: boolean; mode?: ResearchMode; demo: boolean; background?:WritingPermission }
type Phase = '筛选' | '文献检索' | '全文阅读' | '核对主题' | '事件归并' | '统计' | '主动调查' | '章节规划' | '分章写作' | '撰写' | '保存'
type Status = 'running' | 'failed' | 'done' | 'partial' | 'cancelled'
export type ResearchLog = {
  id: string; name: string; time: string; phase: Phase; status: Status; detail: string
  done: number; total: number; report?: string; history: string[]; trace?:string[]; demo: boolean
  estimate?:WorkEstimate; elapsedMs?:number
}
const logKey = 'wejourney.research.log.v1'
const listeners = new Set<()=>void>()
type ActiveRun = { controller: AbortController; kind: 'research' | 'rewrite' }
const activeRuns = new Map<string, ActiveRun>()
let logs: ResearchLog[] = []
if (typeof window !== 'undefined') {
  try {
    const list = JSON.parse(localStorage.getItem(logKey) || '[]')
    if (Array.isArray(list)) logs = list.filter(r => r && Array.isArray(r.history)).map(r => {
      if(r.status === 'running') return { ...r, status:'failed', detail:'页面已关闭。选择相同的方案与范围重试，将复用已完成的复核。' }
      if(r.status === 'done' && r.report && (r.detail==='已保存统计版，可单独重写正文。' ||
        r.history.some((line:unknown)=>typeof line==='string' && line.startsWith('撰写 · 补查后证据不足'))))
        return {...r,status:'partial',detail:'已保存统计底稿。打开底稿查看未完成原因。'}
      return r
    })
  } catch { /* an empty run log does not affect the report library */ }
}
export function subscribe(listener:()=>void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
export const readLogs = () => logs
export function unlinkReport(id:string) {
  if(!logs.some(item=>item.report===id)) return
  logs=logs.map(item=>item.report===id ? {...item,report:undefined,detail:'报告已从本机研究库删除。'} : item)
  try { localStorage.setItem(logKey, JSON.stringify(logs)) } catch { /* session state remains usable */ }
  for(const listener of listeners) listener()
}
function record(entry:ResearchLog) {
  logs = [entry, ...logs.filter(row => row.id !== entry.id)].slice(0,30)
  try { localStorage.setItem(logKey, JSON.stringify(logs)) } catch { /* keep progress in memory */ }
  for (const listener of listeners) listener()
}
/** Cancel one task by id; with no id (legacy callers) cancel every active research task. */
export const cancelRun = (id?: string) => {
  if (id) { activeRuns.get(id)?.controller.abort(); return }
  for (const run of activeRuns.values()) run.controller.abort()
}

function claimRun(id: string, kind: ActiveRun['kind']) {
  if ([...activeRuns.values()].some(run => run.kind === kind)) {
    throw Error(kind === 'research' ? '另一份研究正在进行，请等待它完成或先停止。' : '另一份写作任务正在进行，请等待它完成或先停止。')
  }
  const controller = new AbortController()
  activeRuns.set(id, { controller, kind })
  return controller
}

type BudgetContext = { id:string; maxCalls:number; maxTokens:number }
async function api<T>(path:string, body:unknown, signal:AbortSignal, budget?:BudgetContext) {
  const started=Date.now()
  let response
  try {
    const headers:Record<string,string> = { 'Content-Type':'application/json' }
    if (budget) {
      headers['X-Wejourney-Run'] = budget.id
      headers['X-Wejourney-Budget-Calls'] = String(budget.maxCalls)
      headers['X-Wejourney-Budget-Tokens'] = String(budget.maxTokens)
    }
    response = await fetch('/api/research/'+path, { method:'POST', headers,
      body: JSON.stringify(body), signal:AbortSignal.any([signal,AbortSignal.timeout(path==='write'?330_000:240_000)]) })
  } catch (error) {
    signal.throwIfAborted()
    throw Object.assign(Error(error instanceof Error && error.name === 'TimeoutError' ? '模型响应超时。可重试，已完成的阅读批次会保留。' : '研究服务未连接，请检查本机服务。'),{status:error instanceof Error && error.name==='TimeoutError'?504:503})
  }
  const data = await response.json().catch(()=>null)
  if (!response.ok || !data) throw Object.assign(Error(response.status === 404 ? '本机服务尚未加载 Skill 接口，请重启 wejourney。'
    : data?.error || '没有收到有效的研究结果，请重试。'),{status:response.status,code:data?.code,modelCalls:data?.modelCalls})
  // A final writing request may include an additional editing or repair call.
  if (path!=='create') recordWorkSample('research',(Date.now()-started)/(Number.isSafeInteger(data.modelCalls)&&data.modelCalls>0?data.modelCalls:1))
  return data as T
}

export function assistantRequest<T>(path:'assistant'|'affinity-review', body:unknown, signal:AbortSignal) {
  return api<T>(path,body,signal)
}

export async function createSkill(goal:string, previous:ResearchSkill | undefined, signal:AbortSignal) {
  const result = await api<{skill:ResearchSkill}>('create',{goal,previous},signal)
  return checkSkill(result.skill)
}
export async function readModel(signal?:AbortSignal) {
  const response = await fetch('/api/settings/model',{signal})
  if (!response.ok) throw Error('无法读取模型设置。')
  const data = await response.json()
  return data.configured ? { model:String(data.model), endpoint:String(data.endpoint) } : null
}

const norm = (s:string) => s.normalize('NFKC').toLowerCase()
export function candidateIndices(skill:ResearchSkill, messages:readonly Message[]) {
  const keys = skill.keywords.map(norm)
  const exclusions = skill.exclusions.map(norm)
  const hits: number[] = []
  for (let i=0; i<messages.length; i++) {
    const m = messages[i]
    if (!hasChatText(m)) continue
    const text = norm(m.text)
    if (exclusions.some(k => text.includes(k))) continue
    if (skill.kind==='affinity' || keys.some(k=>text.includes(k)) ||
      (skill.kind==='goodnight' && /晚安|早[些点]睡|good\s*night|好梦|先睡|睡啦/.test(text)) ||
      (skill.kind==='dinner' && /请.{0,4}[吃喝客]|[买埋]单|付[了款钱完过]|结[账帐]|顿我|我.{0,4}请|破费/.test(text))) hits.push(i)
  }
  return hits
}

// Predict an uncached run. The reading plan already counts metadata and overlapping
// context. Reuse it for the estimate and for submission, without an extra scan.
function estimateRun(skill:ResearchSkill,plan:ReadingPlan|undefined,budget:ResearchBudget) {
  if(!plan?.windows.length) return combineEstimates()
  const batches=plan.windows.length
  const investigate=canInvestigate(skill)&&budget.rounds>0
  const multi=batches>1 && canInvestigate(skill) && effectiveSkill(skill).intent==='study'
  const explore=multi && investigate
  const inquiries=investigate?budget.rounds+1:0
  const sections=investigate&&budget.sectionWriting&&budget.chapters>1?budget.chapters:0
  const passes=1+Number(budget.edit)
  const {style:_style,narrative:_narrative,literature:_literature,analyses:_analyses,...criteria}=skill
  const overhead=inputEstimate({skill:criteria})
  const reading=estimateWork({
    kind:'research',requests:batches,parallel:budget.concurrency,
    inputChars:plan.characters,inputTokens:plan.estimatedTokens+plan.pieces.length*3,
    extraInputPerRequest:overhead,
    outputPerRequest:Math.ceil(100+Math.min(1250,plan.estimatedTokens/batches*.11)),
  })
  // The observations, chapter count and draft length are unknown before reading.
  // Estimate them separately so serial stages cannot overlap the reading workers.
  const candidates=Math.ceil(plan.readable/12)
  const observations=Math.min(80,candidates)
  const preview=explore?estimateWork({kind:'research',requests:1,serialRequests:1,inputChars:0,
    extraInputPerRequest:overhead+4600,outputPerRequest:600}):undefined
  const checks=multi&&budget.scopeReview?estimateWork({kind:'research',requests:Math.ceil(candidates/48),
    parallel:budget.concurrency,inputChars:0,extraInputPerRequest:overhead+9500,outputPerRequest:220}):undefined
  const specialists=explore?estimateWork({kind:'research',requests:Math.min(6,budget.chapters),
    parallel:budget.concurrency,inputChars:0,extraInputPerRequest:overhead+7000,outputPerRequest:460}):undefined
  const brief=overhead+850+observations*82
  const followUp=inquiries?estimateWork({
    kind:'research',requests:inquiries,serialRequests:inquiries,inputChars:0,
    extraInputPerRequest:brief+Math.min(plan.estimatedTokens,5500),outputPerRequest:750+(explore?budget.chapters*220:0),
  }):undefined
  const chapters=sections?estimateWork({
    kind:'research',requests:sections,parallel:budget.concurrency,inputChars:0,
    extraInputPerRequest:overhead+1100+Math.ceil(observations*82/sections),outputPerRequest:550,
  }):undefined
  const articleTokens=Math.min(3200,650+observations*46)
  const writing=estimateWork({
    kind:'research',requests:passes,serialRequests:passes,inputChars:0,
    inputTokens:brief*passes+sections*550*passes+Number(budget.edit)*articleTokens,
    outputPerRequest:articleTokens,
  })
  return combineEstimates(preview,reading,checks,specialists,followUp,chapters,writing)
}

export function estimateResearch(skill:ResearchSkill,messages:readonly Message[],mode:ResearchMode,budget:ResearchBudget=readBudget()) {
  const total=messages.length
  const keywordHits=candidateIndices(skill,messages).filter(i=>skill.kind!=='topic'||!skill.focus||skill.focus==='both'||messages[i].sender===skill.focus).length
  if(mode==='local') return {total,readable:messages.filter(hasChatText).length,keywordHits,batches:0,calls:0,minimumCalls:0,maxCalls:0,maxTokens:0,characters:0,estimatedTokens:0,estimate:combineEstimates()}
  const plan=planReading(messages,skill)
  const {windows,readable,characters,estimatedTokens}=plan
  const estimate=estimateRun(skill,plan,budget)
  const minimumCalls=windows.length?windows.length+1:0
  return {total,readable,keywordHits,batches:windows.length,calls:estimate.requests,minimumCalls,maxCalls:budget.maxCalls,maxTokens:budget.maxTokens,characters,estimatedTokens,estimate}
}

// Give the writer the same comparisons the reader sees. Only computed cells
// go into this list, never editable prose, source messages or contact details.
export function writingMetrics(result:ResearchResult,figures:StudyGraphic[]|undefined=result.layout?.figures):ResearchResult['metrics'] {
  const {table,charts}=result
  const cells=table.rows.flatMap(([row,...values])=>values.map((value,i)=>({
    label:table.title+' · '+row+' · '+table.headers[i+1],value,
  })))
  // The older charts include arbitrary equal-width time buckets. They do not
  // describe calendar months and should never accompany the new summaries.
  if(figures) return [...result.metrics,...cells,...figures.flatMap(f=>(f.measures??[]).map(({label,value,detail})=>({
    label,value,detail:detail??f.caption,
  })))]
  const points=charts.flatMap(chart=>chart.series.flatMap(series=>series.values.map((value,i)=>({
    label:chart.title+' · '+series.name+' · '+chart.labels[i],
    value:String(value)+(chart.unit?' '+chart.unit:''),
    detail:chart.caption,
  }))))
  return [...result.metrics,...cells,...points]
}

type ResearchStorage = {
  getLeads?:typeof getLeads
  saveLeads?:typeof saveLeads
  getCheck:(key:string)=>Promise<Extraction[]|undefined>
  saveCheck:(key:string,events:Extraction[])=>Promise<unknown>
  saveReport:(id:string,report:ResearchReport)=>Promise<unknown>
}
const browserStorage:ResearchStorage={
  getLeads,saveLeads,
  getCheck:key=>get('checks',key),saveCheck:(key,items)=>put('checks',key,items),
  saveReport:(id,report)=>put('reports',id,report),
}
type Written=Pick<ResearchResult,'title'|'abstract'|'sections'|'conclusion'|'repaired'|'edited'|'editFailed'> & {modelCalls?:number}

export async function writePaper(skill:ResearchSkill, result:ResearchResult, start:string, end:string, messageCount:number,
  signal:AbortSignal,meter=new StudyMeter(),notify:(line:string)=>void=()=>{},portraitHints:readonly string[]=[],runId?:string) {
  const budget:BudgetContext|undefined=runId?{id:runId,maxCalls:meter.budget.maxCalls,maxTokens:meter.budget.maxTokens}:undefined
  const {method,limitations}=result
  if(result.investigation?.insufficient)throw Error('补查后证据不足。请调整研究问题或日期后重新分析。')
  const questions=result.investigation?.questions
  const writingSkill=questions?.length?{...skill,questions}:skill
  const {observations,outline}=writingBrief(result,writingSkill)
  // Older reports can recover event-based plots on rewrite without a fresh
  // archive read. Reply delays still require a previously verified layout.
  const layout=result.layout??('contactId' in result && typeof result.contactId==='string'
    ?buildLayout(skill,result,{contactId:result.contactId,start,end}):undefined)
  const selected=layout?defaultFigures(layout,skill,outline.length||result.sections.length)
    .filter(key=>key!=='moments').flatMap(key=>layout.figures.filter(f=>f.key===key)):undefined
  const figures=selected?.map(({key,kind,title,insight,caption})=>({key,kind,title,insight,caption}))
  const study=skill.kind==='topic'&&effectiveSkill(skill).intent==='study'&&canInvestigate(skill)
  // Old reports can have dozens of unrelated table cells. Keep those in the
  // statistics view without making their largest bucket the writer's thesis.
  const base=study?{...result,metrics:result.metrics.filter(m=>m.label!=='最常聊的内容'),
    table:{...result.table,rows:[]}}:result
  const metrics=writingMetrics(base,selected??(skill.kind==='topic'&&result.events?[]:undefined))
  if(study&&questions?.length){
    // Count only positive, merged records for the questions used in this
    // reading. Historical label inventories and lookup hits are not counts.
    for(const [label,...counts] of result.table.rows){
      if(!label||!counts.length)continue
      counts.slice(0,-1).forEach((value,i)=>{
        if(/^\d+$/.test(value))metrics.push({label:label+' · '+result.table.headers[i+1]+'的主题记录',
          value:value+' 条',detail:'该人作为主发言人的已归并记录数。只比较这类文字证据，不能充当参与、兑现、出场或胜负次数。'})
      })
    }
  }
  if(study)metrics.push(...(result.investigation?.phraseMetrics??[]).map(({label,value,detail})=>({label,value,detail})))
  if(!metrics.length)metrics.push({label:'选区内非系统消息',value:messageCount+' 条'})
  const globalCount=metrics.length
  for(const part of outline) if(part.interval) metrics.push({label:part.title+' · 两条消息相隔',value:part.interval,
    detail:'仅为两次发言的时间差，不能据此计算活动时长、等待时长或开始结束时间。'})
  const sources=result.references.filter(r=>r.source!=='crossref'&&r.source!=='archive' && !r.title.startsWith('数据来源')).map(({title,note})=>({title,note}))
  const {analyses:_analyses,...writerSkill}=effectiveSkill(writingSkill)
  const envelope={skill:writerSkill,start,end,messageCount}
  const brief={metrics,method,limitations,sources,caseStudy:result.caseStudy,editorial:true,...(figures?.length?{figures}:{}),
    ...(portraitHints.length&&supportsBackground(skill)?{portraitHints:portraitHints.slice(0,5)}:{})}
  const final={...envelope,result:{...brief,observations,outline,review:meter.budget.edit}}
  const drafts:Array<ResearchResult['sections'][number]|null>=outline.map(()=>null)
  const call=async(input:typeof final,limit:number)=>{
    signal.throwIfAborted()
    const slot=meter.reserve(input,limit)
    try{
      const data=await api<Written>('write',{...input,result:{...input.result,callLimit:slot.limit}},signal,budget)
      slot.settle(data.modelCalls??1)
      return data
    }catch(error){
      slot.settle((error as {modelCalls?:number})?.modelCalls??slot.limit)
      throw error
    }
  }
  if(meter.budget.sectionWriting && outline.length>1){
    let next=0,done=0,failed=0
    // Leave space for the complete article and the editor. An incomplete
    // chapter never blocks the final pass from reading its primary sources.
    const headroom=inputEstimate(final)+outline.length*1300
    const reserve=meter.budget.edit?2:1
    async function worker(){
      while(next<outline.length){
        signal.throwIfAborted()
        const i=next++,part=outline[i]
        const local=part.indices.map(n=>observations[n-1])
        const sectionMetrics=metrics.slice(0,globalCount)
        const key=part.interval?metrics.findIndex((m,n)=>n>=globalCount&&m.value===part.interval):-1
        if(key>=0)sectionMetrics.push(metrics[key])
        const body={...envelope,result:{...brief,metrics:sectionMetrics,observations:local,sectionOnly:true,review:false,
          outline:[{...part,indices:local.map((_,n)=>n+1)}]}}
        if(meter.calls+reserve>=meter.budget.maxCalls || meter.tokens+inputEstimate(body)+headroom*reserve>meter.budget.maxTokens)continue
        try{
          const data=await call(body,1)
          if(!data.sections?.[0]?.paragraphs?.length)throw Error('本节未返回草稿。')
          const {heading,paragraphs,figureKeys}=data.sections[0]
          // The local metric list excludes other chapters' times. Restore
          // the original key before sending the checked draft to assembly.
          const restore=(s:string)=>key<0?s:s.replaceAll('{{m'+(globalCount+1)+'}}','{{m'+(key+1)+'}}')
          drafts[i]={heading:restore(heading),paragraphs:paragraphs.map(restore),...(figureKeys?.length?{figureKeys}:{})}
        }catch{signal.throwIfAborted();failed++}
        notify('已处理 '+(++done)+' / '+outline.length+' 节。'+(failed?failed+' 节将由合稿补写。':''))
      }
    }
    notify('根据每节的原话分别写作，共 '+outline.length+' 节。')
    await Promise.all(Array.from({length:Math.min(outline.length,meter.budget.concurrency)},worker))
    if(done<outline.length)notify('为合稿保留预算，剩余 '+(outline.length-done)+' 节在合稿时完成。')
  }
  const combined={...envelope,result:{...final.result,...(drafts.some(Boolean)?{drafts}:{})}}
  const input=meter.capacity(combined)?combined:final
  notify('合并正文，按问题核对具体发现、人物归属与原话。')
  const data=await call(input,meter.budget.edit?3:2)
  if (!data?.title || !data.abstract || !Array.isArray(data.sections) || !data.sections.length || !data.conclusion)
    throw Error('模型没有返回完整正文。统计结果仍可保留。')
  return {title:data.title, abstract:data.abstract, sections:data.sections, conclusion:data.conclusion,...(layout?{layout}:{}),repaired:!!data.repaired,
    edited:!!data.edited,editFailed:!!data.editFailed}
}

// Writing-only runs deliberately accept no chat archive. A retry can recover
// the saved evidence without another full read, even after a page reload.
export async function rewriteResearch(report:ResearchReport,skill:ResearchSkill,permission?:WritingPermission,
  storage:Pick<ResearchStorage,'saveReport'>=browserStorage) {
  const draft=draftReason(report)
  if(draft==='insufficient')throw Error(draftExplanation(report))
  const meter=new StudyMeter()
  const id=crypto.randomUUID(),started=Date.now()
  const controller=claimRun(id,'rewrite')
  const {signal}=controller
  const trace=['沿用已保存的统计和写作材料，未重新阅读聊天。']
  const log=(status:Status,detail:string,link?:string)=>record({
    id,name:skill.name+(draft?' · 只重试写作':' · 重写正文'),demo:report.demo,time:new Date(started).toISOString(),
    phase:status==='done'?'保存':'撰写',status,detail,report:link,done:0,total:0,
    history:[],trace:[...trace],elapsedMs:Math.max(0,Date.now()-started),
  })
  try {
    log('running',trace[0])
    const background=await approvedBackground(permission,skill,report.contactId,report.demo,report.start,report.end)
    const prose=await writePaper(skill,report,report.start,report.end,report.messageCount,signal,meter,
      line=>{trace.push(line);log('running',line)},background,id)
    signal.throwIfAborted()
    const investigation=report.investigation&&{...report.investigation,calls:meter.calls,tokens:meter.tokens,trace}
    const next={...report,...prose,skill,investigation,id,ai:true,authorError:undefined,createdAt:new Date().toISOString()}
    await storage.saveReport(id,next)
    log('done',next.editFailed?'已保存通过核验的初稿，独立审稿未完成。':'正文已保存到「我的研究」。',id)
    return next
  } catch(error) {
    const detail=signal.aborted?'已停止写作，原记录仍保留。':error instanceof Error&&error.message?error.message:'写作未完成，请稍后重试。'
    log(signal.aborted?'cancelled':draft?'partial':'failed',detail,report.id)
    throw Error(detail)
  } finally {activeRuns.delete(id)}
}

export async function runResearch(options:RunOptions,storage:ResearchStorage=browserStorage) {
  const {contact,start,end,demo}=options
  const meter=new StudyMeter(options.budget)
  const skill=effectiveSkill(checkSkill(options.skill))
  const mode=options.mode??(options.ai?'deep':'local')
  const ai=mode!=='local'
  const messages=options.messages.filter(m=>!isSystemMessage(m)).sort((a,b)=>a.at.localeCompare(b.at))
  if(!messages.length || !start || !end || start>end || contact.kind!=='private' || messages.some(m=>m.contactId!==contact.id || m.at.slice(0,10)<start || m.at.slice(0,10)>end))
    throw Error('请选择一位好友和有消息的日期范围。')
  if(!ai && skill.intent==='behavior') throw Error('行为类比需要阅读具体对话，请选择深度分析或论文研究。')
  if(!ai && skill.kind==='topic' && !skill.keywords.length) throw Error('快速分析需要检索词。也可以选择全文阅读。')
  if(new Set(messages.map(m=>m.id)).size!==messages.length) throw Error('选区含重复消息编号，请检查档案。')
  const plan=ai?planReading(messages,skill):undefined
  const estimate=estimateRun(skill,plan,meter.budget)
  const id=crypto.randomUUID()
  const controller=claimRun(id,'research')
  const started=Date.now()
  let entry:ResearchLog={id,name:skill.name,time:new Date(started).toISOString(),status:'running',phase:'筛选',estimate,
    detail:'',done:0,total:0,history:[],demo}
  function step(phase:Phase, detail:string, patch:Partial<ResearchLog>={}) {
    const history = entry.phase===phase ? entry.history : [...entry.history, entry.phase+' · '+entry.detail]
    entry={...entry,phase,detail,history,elapsedMs:Math.max(0,Date.now()-started),...patch}
    record(entry)
  }
  try {
    step('筛选',messages.length.toLocaleString()+' 条消息 · '+start+' 至 '+end)
    await new Promise(resolve=>setTimeout(resolve,30))
    controller.signal.throwIfAborted()
    const {signal}=controller
    const runBudget:BudgetContext={id,maxCalls:meter.budget.maxCalls,maxTokens:meter.budget.maxTokens}
    const keywords=candidateIndices(skill,messages).filter(i=>skill.kind!=='topic'||skill.focus==='both'||messages[i].sender===skill.focus)
    const coverage:ResearchCoverage={total:messages.length,readable:messages.filter(hasChatText).length,keywordHits:keywords.length,
      reviewed:0,batches:0,cached:0,accepted:0,rejected:0,uncertain:0,merged:0}
    let events:Extraction[]|undefined
    let study=skill
    let leads:ResearchLead[]=[]
    let scopeNote=''
    step('筛选',start+' 至 '+end+' · '+messages.length+' 条消息，'+coverage.readable+' 条文字，'+(messages.length-coverage.readable)+' 条为空或仅媒体。'+
      (skill.kind==='topic'?'检索词命中 '+keywords.length+' 条。':''))
    if(ai && !coverage.readable) throw Error('选区没有可阅读的文字，请先补充语音转写或选择其他日期。')
    const literatureMode=mode==='paper'&&!meter.budget.literature?'deep':mode
    step('文献检索',literatureMode==='paper'?'正在通过 Crossref 检索方法文献。':'正在核对内置方法来源。')
    const literature=await collectLiterature(skill,literatureMode,signal)
    step('文献检索',literature.note)
    signal.throwIfAborted()
    if(plan) {
      const config=await readModel(signal)
      if(!config) throw Error('请先配置文本模型 API，或改用快速分析。')
      if(meter.budget.rounds && plan.windows.length>1 && canInvestigate(skill) && skill.intent==='study'){
        const found=await discover(skill,messages,keywords,{...config,contact:contact.id,demo,start,end},storage,meter,signal,
          plan.windows.length,body=>api<{leads:ResearchLead[]}>('explore',body,signal,runBudget),line=>step('主动调查',line))
        study=found.skill
        leads=found.leads
      }
      const {style: _style,narrative: _narrative,literature: _literature,analyses: _analyses,...criteria}=study
      coverage.batches=plan.windows.length
      step('全文阅读','逐批提交 '+plan.readable+' 条文字，关键词不限制阅读范围。',{total:plan.windows.length})
      const result=await readAll(plan,study,{...config,contact:contact.id,demo},signal,
        batch=>{
          const body={skill:criteria,...batch}
          meter.reserve(body)
          return api('extract',body,signal,runBudget)
        },
        {get:storage.getCheck,save:storage.saveCheck},
        (done,cached,targets,split)=>step('全文阅读','已核对 '+targets+' / '+plan.pieces.length+' 个文本片段，复用 '+cached+' 批。'+(split?'已拆分 '+split+' 个未完成批次。':''),{done}),meter.budget.concurrency)
      coverage.reviewed=plan.readable
      coverage.cached=result.cached
      events=result.events
      step('全文阅读','完整覆盖 '+plan.readable+' 条文字，共 '+coverage.batches+' 批，复用 '+result.cached+' 批。'+
        (result.split?'自动拆分 '+result.split+' 次。':'')+'提取 '+events.length+' 条观察。')
      if(meter.budget.scopeReview && plan.windows.length>1 && canInvestigate(skill) && skill.intent==='study'){
        const guarded=await reviewScope(study,messages,events,{...config,contact:contact.id,demo},storage,meter,signal,
          body=>api<ScopeResponse>('scope',body,signal,runBudget),line=>step('核对主题',line))
        events=guarded.events
        scopeNote=guarded.note
      }
    } else step('全文阅读','本机规则统计，未调用外部模型。')
    signal.throwIfAborted()
    step('事件归并','按消息核对发言人，合并重叠证据。')
    const result=buildStudy(study,messages,events,coverage,keywords)
    result.mode=mode
    result.references=literature.references
    result.literatureNote=literature.note
    result.references.push({source:'archive',title:'数据来源 · '+(demo?'wejourney 虚构演示档案':'双人聊天导出记录')+'，'+start+' 至 '+end+'。统计口径见研究方法。'})
    if(ai) result.method+=' 分 '+coverage.batches+' 批覆盖 '+coverage.reviewed+' 条文字。'+scopeNote
    if(ai && !result.events?.length) result.caseStudy=true
    step('事件归并',ai?'支持 '+coverage.accepted+' 条，合并后 '+coverage.merged+' 条，待确认 '+coverage.uncertain+' 条，明确排除 '+coverage.rejected+' 条。':'按本机规则计算，未进行语义判断。')
    const trace:string[]=[]
    function progress(phase:Phase,line:string) {
      trace.push(line)
      step(phase,line,{trace:[...trace]})
    }
    if(ai && meter.budget.rounds && canInvestigate(study) && (result.events?.length||keywords.length||leads.length)) {
      step('主动调查','按选中的好友和日期回查线索。')
      result.investigation=await investigate(study,messages,result.events??[],{contactId:contact.id,start,end},meter,signal,
        body=>api<InquiryAnswer>('inquire',body,signal,runBudget),line=>progress('主动调查',line),keywords,leads)
      const count=result.investigation.chapters.length
      if(count){
        step('章节规划','选定 '+count+' 节，各节原话可以在个人版中回看。')
        result.method+=' 补查的原话用于核实具体发现，不重复计入主题记录。'
        if(result.investigation.phraseMetrics?.length)result.method+=' 整句次数按去除首尾空白后的全文精确匹配，包含其他话题，不能当作实际活动次数。'
      }
    }
    if(ai&&canInvestigate(study)&&study.intent==='study'&&!result.investigation?.chapters.length&&!coverage.accepted){
      result.investigation??={chapters:[],trace,calls:meter.calls,tokens:meter.tokens}
      result.investigation.insufficient=true
    }
    signal.throwIfAborted()
    const layout=buildLayout(skill,result,{contactId:contact.id,start,end},messages)
    if(layout)result.layout=layout
    step('统计',layout?'本机算出 '+result.metrics.length+' 项基础指标，可选 '+layout.figures.length+' 张图、'+
      (layout.tables.length+(layout.findings?.length??0)+Number(!!result.table.rows.length))+' 张表。'+(layout.moments.length?'已核对章节中的对话时间线。':''):
      result.caseStudy?'证据较少，采用简短个案形式。':result.metrics.length+' 项指标，'+result.charts.length+' 张图，'+result.evidence.length+' 条代表性摘录。')
    const report:ResearchReport={...result,id,skill,contactId:contact.id,contactName:contact.name,start,end,
      messageCount:messages.length,createdAt:new Date().toISOString(),ai:false,demo,reviewed:ai}
    if(ai && result.investigation?.insufficient) {
      report.abstract='读完对话后，暂时找不到能把这件事讲完整的原话。'
      report.sections=[{heading:'能确认到哪一步',paragraphs:['初读时找到的线索，放回前后的对话里看，还不足以支持进一步的判断。']}]
      report.conclusion='先把问题留着。仅凭这些聊天，还没法给出可靠答案。'
      step('撰写','补查后证据不足，已保留原始统计，未编写故事。')
    } else if(ai) {
      step('撰写','正在整理写作材料。')
      try {
        const hints=await approvedBackground(options.background,skill,contact.id,demo,start,end)
        Object.assign(report,await writePaper(skill,result,start,end,messages.length,controller.signal,meter,
          line=>progress(line.startsWith('合并')?'撰写':'分章写作',line),hints,id),{ai:true})
        step('撰写',report.editFailed?'独立审稿未完成，已保留通过校验的初稿。':report.edited?'已完成独立审稿，正文通过指标、引用和格式校验。':'正文已通过指标、引用和格式校验。')
      } catch (error) {
        controller.signal.throwIfAborted()
        report.authorError=error instanceof Error&&error.message.trim()?error.message:'模型未完成写作。'
        step('撰写','写作未完成，保留统计底稿。'+report.authorError)
      }
    } else step('撰写','已使用本机统计摘要。')
    controller.signal.throwIfAborted()
    step('保存','正在写入本机研究库。')
    if(report.investigation)Object.assign(report.investigation,{trace,calls:meter.calls,tokens:meter.tokens})
    await storage.saveReport(id,report)
    const draft=draftReason(report)
    step('保存',draft?'仅保存了统计底稿。'+draftExplanation(report)+(draft==='writing'?' 可打开底稿只重试写作。':''):'已保存到「我的研究」。',
      {status:draft?'partial':'done',report:id})
    return report
  } catch(error) {
    const stopped=controller.signal.aborted
    controller.abort()
    const detail=stopped?'已停止。相同范围重新运行可复用完成的批次。':error instanceof Error?error.message:'研究运行失败，请重试。'
    step(entry.phase,detail,{status:stopped?'cancelled':'failed'})
    throw Error(detail)
  } finally { activeRuns.delete(id) }
}
