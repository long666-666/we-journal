import { hasChatText } from '../editorialMessages'
import type { Message } from '../types'
import type { StudyMeter } from './budget'
import { chooseObservations } from './materials'
import type { Investigation, ResearchChapter, ResearchEvent, ResearchLead, ResearchMetric, ResearchPoint, ResearchSkill } from './types'

type Lookup = {tool:'context'|'related';id:string} | {tool:'day';day:string} | {tool:'search';query:string}
type Proposal = Pick<ResearchChapter,'title'|'angle'|'ids'|'compare'|'question'|'facts'>
export type InquiryAnswer = {requests:Lookup[];chapters:Proposal[];summary:string}
export type InquiryInput = {
  skill: ResearchSkill; round:number; final:boolean; limit:number; history:string[]
  events:Omit<ResearchEvent,'sourceIds'|'sceneId'>[]; messages:ResearchPoint[]
  assignment?:string; findings?:Proposal[]
}
type Scope = {contactId:string; start:string; end:string}
const norm=(s:string)=>s.normalize('NFKC').toLowerCase().replace(/[\s\p{P}]/gu,'')
const sample=<T>(items:T[],limit:number)=>items.length<=limit?items:
  Array.from({length:limit},(_,i)=>items[Math.round(i*(items.length-1)/Math.max(1,limit-1))])
const unique=<T>(items:T[])=>[...new Set(items)]
const clip=(s:string,n:number)=>s.length<=n?s:s.slice(0,n-1).replace(/[\uD800-\uDBFF]$/u,'')+'…'
const time=(s:string)=>Date.parse(s+'Z')
const grams=(s:string)=>{
  const pairs=new Set<string>()
  for(let i=1;i<s.length;i++)pairs.add(s.slice(i-1,i+1))
  return pairs
}
export const canInvestigate=(skill:ResearchSkill)=>skill.kind==='topic' &&
  !/本人自述|明确自述|有没有对象|是否单身|是否有对象|恋爱状态|情感状态|性取向|性倾向|性别认同|宗教信仰|政治立场|种族|精神疾病/.test(skill.goal) &&
  !skill.dimensions?.some(d=>d.name==='本人自述')

// The index has no reference to any other conversation. Numeric handles are
// valid only in this study. Every tool result is resolved back to a local row.
export class ResearchIndex {
  private readonly keys=new Map<string,number>()
  private readonly days=new Map<string,number[]>()
  private readonly texts:string[]=[]
  private readonly excluded=new Set<number>()
  private readonly anchors=new Map<number,ResearchEvent[]>()
  constructor(private rows:readonly Message[],events:readonly ResearchEvent[],scope:Scope) {
    if(!scope.contactId || !scope.start || !scope.end || scope.start>scope.end)throw Error('缺少有效的研究范围。')
    rows.forEach((m,i)=>{
      const day=m.at.slice(0,10)
      if(m.contactId!==scope.contactId || day<scope.start || day>scope.end || !Number.isFinite(time(m.at)) ||
        this.keys.has(m.id) || (i && m.at<rows[i-1].at))throw Error('调查材料与所选好友、时间范围或消息顺序不符。')
      this.keys.set(m.id,i)
      this.texts.push(hasChatText(m)?norm(m.text):'')
      if(!hasChatText(m)) return
      if(!this.days.has(day))this.days.set(day,[])
      this.days.get(day)!.push(i)
    })
    for(const e of events) {
      const i=this.keys.get(e.id)
      if(i===undefined || e.sourceIds.some(id=>!this.keys.has(id)))throw Error('调查引用了选区以外的消息。')
      if(e.outsideTopic){this.excluded.add(i);continue}
      if(!this.anchors.has(i)) this.anchors.set(i,[])
      this.anchors.get(i)!.push(e)
    }
    for(const i of this.anchors.keys())this.excluded.delete(i)
  }
  handle(id:string){const k=this.keys.get(id);return k===undefined?'':String(k+1)}
  private valid(i:number){return Number.isInteger(i) && i>=0 && i<this.rows.length && !this.excluded.has(i) && hasChatText(this.rows[i])}
  point(i:number,local=false):ResearchPoint {
    if(!this.valid(i))throw Error('无法回查这条文字。')
    const {id,sender,at,text}=this.rows[i]
    return {id:local?id:String(i+1),sender,at,text:clip(text.trim(),350)}
  }
  private around(i:number,radius:number) {
    const out=[i]
    for(let d=1;d<=radius;d++)for(const j of [i-d,i+d]) {
      if(this.valid(j)&&Math.abs(time(this.rows[j].at)-time(this.rows[i].at))<=45*60000)out.push(j)
    }
    return out
  }
  // Each question gets a different cross-section, including records that
  // were uncertain, and literal matches outside the extraction sample.
  forQuestion(lead:ResearchLead,events:ResearchEvent[],skill:ResearchSkill) {
    const words=unique(lead.terms.map(norm).filter(Boolean))
    const relevant=events.filter(e=>!e.outsideTopic&&(lead.name===e.label||
      words.some(w=>norm(e.subject+e.reason).includes(w))))
    // Include a few returns to the same subject rather than losing every
    // sequel to the general-purpose diversity sampling pass.
    const subjects=new Map<string,ResearchEvent[]>()
    for(const e of relevant) {
      const key=norm(e.subject)
      if(e.stance!=='support'||key.length<2)continue
      const group=subjects.get(key)??[]
      if(!group.length||group.at(-1)!.at.slice(0,10)!==e.at.slice(0,10))group.push(e)
      subjects.set(key,group)
    }
    const returns=[...subjects.values()].filter(xs=>xs.length>=2).sort((a,b)=>b.length-a.length)
      .slice(0,3).flatMap(xs=>sample(xs,3))
    const winners=chooseObservations(relevant,25,{...skill,questions:[lead.question],keywords:lead.terms})
    const uncertain=sample(relevant.filter(e=>e.stance==='unclear'),6)
    const picked=unique([...returns,...winners]).slice(0,25).concat(uncertain)
    const byTerm=words.map(w=>sample(this.texts.flatMap((text,i)=>text.includes(w)&&this.valid(i)?[i]:[]),6))
    const hits=unique(Array.from({length:6},(_,k)=>byTerm.flatMap(xs=>xs.slice(k,k+1))).flat())
    const ids=unique([...picked.map(e=>this.keys.get(e.id)!),...hits.slice(0,16)])
    const linked=picked.flatMap(e=>e.sourceIds.map(id=>this.keys.get(id)!)).filter(i=>this.valid(i))
    const adjacent=ids.flatMap(i=>this.around(i,2))
    const selected=unique([...ids,...linked,...adjacent,...hits]).slice(0,96).sort((a,b)=>a-b)
    return {picked,messages:selected.map(i=>this.point(i))}
  }
  // Literal message counts and reviewed topic anchors have distinct units.
  // Never infer the number of activities from either one.
  phraseMetrics(chapters:ResearchChapter[],lookups:readonly string[]) {
    const terms=new Set(lookups.map(s=>s.trim()))
    const eligible=unique(chapters.flatMap(c=>c.points
      .filter(p=>c.ids.includes(p.id)&&/^[\p{L}]{2,12}$/u.test(p.text)&&!/^(.)\1+$/u.test(p.text))
      .map(p=>p.text)))
    const repeats=new Map<string,number>()
    for(const [i,anchors] of this.anchors)if(anchors.some(e=>e.stance==='support')){
      const text=this.rows[i].text.trim()
      repeats.set(text,1+(repeats.get(text)??0))
    }
    const queries=eligible.filter(text=>terms.has(text)||(repeats.get(text)??0)>=2)
      .sort((a,b)=>(repeats.get(b)??0)-(repeats.get(a)??0))
    const metrics:ResearchMetric[]=[]
    for(const text of queries) {
      const counts={self:0,other:0},supported={self:0,other:0},days=new Set<string>()
      for(const [i,row] of this.rows.entries()){
        if(!this.texts[i]||row.text.trim()!==text)continue
        counts[row.sender]++;days.add(row.at.slice(0,10))
        if(this.anchors.get(i)?.some(e=>e.stance==='support'))supported[row.sender]++
      }
      if(days.size<2||!supported.self&&!supported.other)continue
      const label='整句「'+text+'」'
      for(const sender of ['self','other'] as const){
        const actor=sender==='self'?'我':'对方'
        metrics.push({label:label+' · 全部话题 · '+actor,value:counts[sender]+' 条',phrase:{text,sender,scope:'all'},
          detail:'选定日期内整句相同的文字，含其他话题。不能解释为本题邀约数、参与数或局数。'},
          {label:label+' · 本题主证据 · '+actor,value:supported[sender]+' 条',phrase:{text,sender,scope:'supported'},
            detail:'这句被纳入本题支持记录的不同主消息数。同一轮对话中的重复消息可能已合并，仅表示消息数。'})
      }
      if(metrics.length>=12)break
    }
    return metrics
  }
  lookup(op:Lookup,visible:ReadonlySet<string>):number[] {
    if(op.tool==='search'){
      const needle=norm(op.query)
      if(!needle||needle.length>48)return []
      const hits:number[]=[]
      for(let i=0;i<this.texts.length;i++)if(this.texts[i].includes(needle)&&this.valid(i))hits.push(i)
      // Send several complete exchanges rather than a page of disconnected hits.
      const selected=sample(hits,8)
      return unique([...selected,...selected.flatMap(i=>this.around(i,2))]).slice(0,36)
    }
    if(op.tool==='day'){
      const items=(this.days.get(op.day)??[]).filter(i=>this.valid(i))
      if(items.length<=24)return items
      const anchors=sample(items.filter(i=>this.anchors.has(i)),6)
      return unique([...anchors,...sample(items,9),...anchors.flatMap(i=>this.around(i,3))])
        .filter(i=>this.rows[i].at.startsWith(op.day)).slice(0,24)
    }
    if(!visible.has(op.id))return []
    const i=Number(op.id)-1
    if(!this.valid(i))return []
    if(op.tool==='context')return this.around(i,11)
    if(op.tool!=='related')return []
    // Match topic names and distinctive adjacent characters, including other
    // days and other extraction windows. This is lexical, not a vector search.
    const subjects=(this.anchors.get(i)??[]).map(e=>norm(e.subject)).filter(s=>s.length>=2)
    const pairs=grams(this.texts[i].slice(0,120)+subjects.join(' '))
    const scores:{index:number;score:number}[]=[]
    for(let j=0;j<this.rows.length;j++) {
      if(Math.abs(j-i)<3 || !this.texts[j] || this.excluded.has(j))continue
      let score=0
      const text=this.texts[j]
      if(subjects.some(s=>text.includes(s)||this.anchors.get(j)?.some(e=>norm(e.subject)===s)))score+=8
      const candidate=grams(text.slice(0,350))
      for(const pair of candidate) if(pairs.has(pair))score++
      if(score) scores.push({index:j,score:score/Math.sqrt(6+candidate.size)})
    }
    return scores.sort((a,b)=>b.score-a.score||a.index-b.index).slice(0,20).map(s=>s.index)
  }
  chapter(c:Proposal,visible:ReadonlySet<string>,skill:ResearchSkill):ResearchChapter|undefined {
    if(!c.title?.trim() || !c.angle?.trim() || !Array.isArray(c.ids) || !c.ids.length || c.ids.length>8 ||
      c.ids.some(id=>!visible.has(id)||!this.valid(Number(id)-1)) || unique(c.ids).length!==c.ids.length)return
    const selected=c.ids.map(id=>Number(id)-1)
    const found=selected.map(i=>this.rows[i])
    if(skill.focus && skill.focus!=='both' && !found.some(m=>m.sender===skill.focus))return
    // A question can precede the actual evidence. Put an attributed event of
    // the requested speaker first, without changing the timeline order.
    const rank=(m:Message)=>(skill.focus && skill.focus!=='both' && m.sender!==skill.focus?2:0)
      +Number(!this.anchors.has(this.keys.get(m.id)!))
    found.sort((a,b)=>rank(a)-rank(b))
    // Add directly linked turns to make a fragment intelligible. The anchors
    // and any comparison always remain exactly the ones chosen by the editor.
    const linked=selected.flatMap(i=>(this.anchors.get(i)??[]).flatMap(e=>e.sourceIds.map(id=>this.keys.get(id)!)))
    const points=unique([...selected,...linked.filter(i=>this.valid(i))]).slice(0,10).sort((a,b)=>a-b).map(i=>this.point(i,true))
    const chapter:ResearchChapter={title:clip(c.title,48),angle:clip(c.angle,200),ids:found.map(m=>m.id),points}
    if(c.question)chapter.question=clip(c.question,120)
    const facts=(c.facts??[]).filter(f=>f.sourceIds.length>0&&f.sourceIds.every(id=>c.ids.includes(id)))
      .map(f=>({subject:f.subject,finding:f.finding,sourceIds:unique(f.sourceIds.map(id=>this.rows[Number(id)-1].id))}))
    if(facts.length)chapter.facts=facts
    if(c.compare?.length===2 && c.compare[0]!==c.compare[1] && c.compare.every(id=>c.ids.includes(id))){
      const [a,b]=c.compare.map(id=>this.rows[Number(id)-1]).sort((a,b)=>a.at.localeCompare(b.at))
      const seconds=(time(b.at)-time(a.at))/1000
      if(seconds>0) {
        chapter.compare=[a.id,b.id]
        chapter.interval=[Math.floor(seconds/86400),Math.floor(seconds/3600)%24,Math.floor(seconds/60)%60,seconds%60]
          .map((n,i)=>n?n+' '+['天','小时','分钟','秒'][i]:'').filter(Boolean).join(' ')
      }
    }
    return chapter
  }
}

export async function investigate(skill:ResearchSkill,rows:readonly Message[],events:ResearchEvent[],scope:Scope,
  meter:StudyMeter,signal:AbortSignal,ask:(body:InquiryInput)=>Promise<InquiryAnswer>,notify:(line:string)=>void=()=>{},
  keywords:readonly number[]=[],leads:ResearchLead[]=[]) {
  const trace:string[]=[]
  const output:Investigation={chapters:[],trace,calls:0,tokens:0}
  const log=(s:string)=>{trace.push(s);notify(s)}
  const {rounds,chapters:limit}=meter.budget
  if(!canInvestigate(skill)||!rounds||(!events.length&&!keywords.length&&!leads.length)||events.some(e=>e.subject==='本人自述'))return output
  const index=new ResearchIndex(rows,events,scope)
  const eventsForEditor=[...chooseObservations(events,78,skill),...sample(events.filter(e=>!e.outsideTopic&&e.stance==='unclear'),8)]
  const excluded=new Set(events.filter(e=>e.outsideTopic).map(e=>e.id))
  for(const e of eventsForEditor)excluded.delete(e.id)
  const observation=({id,label,subject,reason,stance}:ResearchEvent)=>{
    const key=index.handle(id)
    const {at,sender}=index.point(Number(key)-1)
    return {id:key,at,sender,label,subject,reason,stance}
  }
  const anchors=eventsForEditor.map(observation)
  const seed=unique([...anchors.map(e=>Number(e.id)-1),...sample([...keywords],events.length?8:60),
    ...eventsForEditor.flatMap(e=>e.sourceIds.map(id=>Number(index.handle(id))-1))])
    .filter(i=>rows[i]&&!excluded.has(rows[i].id)&&hasChatText(rows[i]))
  const seen=new Set<string>(),history:string[]=[]
  let extra:number[]=[]
  const queries=[...skill.keywords,...leads.flatMap(l=>l.terms)]
  const findings:Proposal[]=[]
  if(leads.length){
    output.questions=leads.map(l=>l.question)
    const tasks=leads.slice(0,limit)
    const byQuestion:Proposal[][]=tasks.map(()=>[])
    let cursor=0,completed=0,skipped=0
    const worker=async()=>{
      while(cursor<tasks.length){
        signal.throwIfAborted()
        const n=cursor++,lead=tasks[n]
        const {picked,messages}=index.forQuestion(lead,events,skill)
        const body:InquiryInput={skill,round:1,limit:1,final:true,history:[],assignment:lead.question,
          events:picked.map(observation),messages}
        // Do not spend the last editorial and writing slots on specialists.
        if(!messages.length||meter.capacity(body)<3||meter.budget.maxTokens-meter.tokens<45_000){skipped++;completed++;continue}
        meter.reserve(body)
        try{
          const answer=await ask(body)
          signal.throwIfAborted()
          const visible=new Set(messages.map(m=>m.id))
          for(const proposed of answer.chapters.slice(0,1)){
            const c={...proposed,question:lead.question}
            if(index.chapter(c,visible,skill))byQuestion[n].push(c)
          }
        }catch{signal.throwIfAborted();skipped++}
        log('分题查证 '+(++completed)+' / '+tasks.length+'，本题回看 '+messages.length+' 条原话。')
      }
    }
    await Promise.all(Array.from({length:Math.min(tasks.length,meter.budget.concurrency)},worker))
    findings.push(...byQuestion.flat())
    log('分题查证得到 '+findings.length+' 组有出处的材料。'+(skipped?skipped+' 个方向未单独完成，交由合稿调查。':''))
  }
  let pinned=unique(findings.flatMap(c=>c.ids.map(id=>Number(id)-1)))
  let previous=findings
  if(pinned.length)output.chapters=findings.map(c=>index.chapter(c,new Set(c.ids),skill)!)
  for(let round=1;round<=rounds+1;round++) {
    signal.throwIfAborted()
    const selected=unique([...pinned,...extra,...seed]).slice(0,100).sort((a,b)=>a-b)
    const messages=selected.map(i=>index.point(i))
    const visible=new Set([...anchors,...messages].map(m=>m.id))
    const body:InquiryInput={skill,round,limit,final:round>rounds,events:anchors,messages,history:history.slice(-12),
      ...(previous.length?{findings:previous}:{})}
    if(meter.capacity(body)<2){output.fallback='预留最后一次写作预算，已停止补查。';break}
    log('第 '+round+' 轮核对 '+anchors.length+' 条观察、'+messages.length+' 条原话。')
    meter.reserve(body)
    try{
      const next=await ask(body)
      signal.throwIfAborted()
      const used=new Set<string>()
      const chapters:ResearchChapter[]=[]
      const accepted:Proposal[]=[]
      for(const proposal of next.chapters.slice(0,limit)){
        // A coordinator can trim a chapter or retitle it without having to
        // transcribe its verified table a second time. Never restore a row
        // whose source has been dropped, or overwrite explicitly empty facts.
        const prior=previous.find(part=>part.question&&part.question===proposal.question)
          ??previous.find(part=>part.ids.some(id=>proposal.ids.includes(id)))
        const retained=prior?.facts?.filter(f=>f.sourceIds.every(id=>proposal.ids.includes(id)))
        const c={...proposal,question:proposal.question??prior?.question,facts:proposal.facts??retained}
        const chapter=index.chapter(c,visible,skill)
        if(!chapter || chapter.ids.every(id=>used.has(id)))continue
        chapters.push(chapter);accepted.push(c)
        chapter.ids.forEach(id=>used.add(id))
      }
      if(chapters.length||body.final||!next.requests.length){
        output.chapters=chapters
        previous=accepted
        pinned=unique(accepted.flatMap(c=>c.ids.map(id=>Number(id)-1)))
      }
      if(body.final||!next.requests.length)break
      const groups:number[][]=[]
      for(const op of next.requests.slice(0,4)) {
        const key=JSON.stringify(op)
        if(seen.has(key))continue
        seen.add(key)
        if(op.tool==='search')queries.push(op.query)
        const items=index.lookup(op,visible)
        const action={search:'检索短词',day:'回看当天',context:'补查前后文',related:'回查相似说法'}[op.tool]
        log(action+'，取回 '+items.length+' 条文字。')
        history.push((key+' 找到 '+items.length+' 条材料').slice(0,160))
        groups.push(items)
      }
      const hits=Array.from({length:36},(_,i)=>groups.flatMap(ids=>ids.slice(i,i+1))).flat()
      if(!hits.length&&chapters.length)break
      extra=unique([...hits,...extra])
    }catch{
      signal.throwIfAborted()
      output.fallback='本轮补查未完成，保留已经核对的材料。'
      break
    }
  }
  if(!output.chapters.length && output.fallback){
    const used=new Set<string>()
    for(const e of eventsForEditor) {
      if(e.stance!=='support'||used.has(e.id)||used.has(e.subject))continue
      const id=index.handle(e.id)
      const chapter=index.chapter({ids:[id],title:e.subject,angle:e.reason},new Set([id]),skill)
      if(!chapter)continue
      output.chapters.push(chapter)
      used.add(e.subject);chapter.points.forEach(p=>used.add(p.id))
      if(output.chapters.length>=limit)break
    }
  }
  if(!output.chapters.length && (!output.fallback||!events.some(e=>e.stance==='support'&&!e.outsideTopic))){
    output.insufficient=true
    log('复核后没有足够材料单独成章，只保留统计和证据限制。')
  }
  if(output.fallback)log(output.fallback)
  if(skill.intent==='study'&&output.chapters.length){
    const metrics=index.phraseMetrics(output.chapters,queries)
    if(metrics.length)output.phraseMetrics=metrics
  }
  log('整理出 '+output.chapters.length+' 节，附 '+new Set(output.chapters.flatMap(c=>c.points.map(p=>p.id))).size+' 条可回看的原话。')
  output.calls=meter.calls;output.tokens=meter.tokens
  return output
}
