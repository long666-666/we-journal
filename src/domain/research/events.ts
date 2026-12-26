import type {Message} from '../types'
import {analyzeResearch} from './analyze'
import type {ResearchSkill, ResearchEvent, Extraction, ResearchResult, ResearchChart, ResearchCoverage} from './types'
import {effectiveSkill,researchFamily} from './skills'
import {storyMaterials} from './materials'

type Side = 'self'|'other'
const sideName = { self:'我', other:'对方' }
const norm = (text:string) => text.normalize('NFKC').toLowerCase().replace(/[\s\p{P}]/gu,'')
const distinct = (xs:string[]) => new Set(xs).size
const days = (xs:ResearchEvent[]) => distinct(xs.map(e=>e.at.slice(0,10)))
const count = (xs:ResearchEvent[],sender:Side) => xs.reduce((sum,e)=>sum+Number(e.sender===sender),0)

// Use the same key for the headline count and the private links. Never group
// two speakers' opinions together or infer a change of mind from repetition.
export function returningSubjects(events:readonly ResearchEvent[]) {
  const groups=new Map<string,ResearchEvent[]>()
  for(const e of events) {
    if(e.stance!=='support' || !norm(e.subject)) continue
    const key=JSON.stringify([e.sender,norm(e.subject)])
    const group=groups.get(key)
    if(group) group.push(e)
    else groups.set(key,[e])
  }
  return [...groups.values()].filter(items=>items.length>1)
    .map(items=>{
      items.sort((a,b)=>a.at.localeCompare(b.at))
      return {first:items[0],last:items.at(-1)!,days:days(items)}
    })
    .filter(group=>group.days>1)
    .sort((a,b)=>b.days-a.days||a.first.at.localeCompare(b.first.at))
}

// Resolve actors and time entirely from the archive. A context message can be
// attached to many observations but cannot, by itself, increase an event count.
export function mergeObservations(input:ResearchSkill,rows:readonly Message[],raw:Extraction[]) {
  const skill=effectiveSkill(input)
  const byId=new Map<string,{message:Message;episode:number;index:number}>()
  let previous=-Infinity, episode=0
  rows.forEach((message,index)=>{
    const time=Date.parse(message.at+'Z')
    if(time-previous>=skill.gapMinutes*60000) episode++
    previous=time
    byId.set(message.id,{message,episode,index})
  })
  const unique=new Map<string,ResearchEvent>()
  for(const e of raw) {
    const anchor=byId.get(e.id)
    if(!anchor || !e.sourceIds.includes(e.id) || e.sourceIds.some(id=>!byId.has(id)))
      throw Error('事件编号无法对应到选区中的原始消息，已停止分析。')
    const {sender,at}=anchor.message
    if(skill.focus!=='both' && sender!==skill.focus) continue
    const key=JSON.stringify([e.id,e.label,norm(e.subject)])
    const existing=unique.get(key)
    if(existing) {
      if(existing.stance!==e.stance) {
        existing.stance='unclear'
        existing.reason='同一证据有相互矛盾的判断，请回到原话核对。'
      }
      existing.sourceIds=[...new Set([...existing.sourceIds,...e.sourceIds])]
    } else unique.set(key,{...e,sender,at,sourceIds:[...new Set([e.id,...e.sourceIds])]})
  }
  const ordered=[...unique.values()].sort((a,b)=>byId.get(a.id)!.index-byId.get(b.id)!.index)
  const merged=new Map<string,ResearchEvent>()
  const sources=new Map<ResearchEvent,Set<string>>()
  const supported=ordered.filter(e=>e.stance==='support')
  const behavior=skill.intent==='behavior'
  // Behavioural observations can describe one exchange from several angles.
  // Use a shared anchor across labels, but never merge distinct speakers.
  const anchors=new Map<string,string>()
  const subjects=new Map<string,string>()
  const frameFor=(e:ResearchEvent)=>skill.kind!=='topic'||skill.grouping==='message'?e.id:
    skill.grouping==='day'?e.at.slice(0,10):byId.get(e.id)!.episode
  for(const e of ordered) {
    const frame=frameFor(e)
    if(behavior && e.stance==='support') {
      const subjectKey=JSON.stringify([frame,e.sender,norm(e.subject)||e.id])
      e.sceneId=anchors.get(e.id)??subjects.get(subjectKey)??e.id
      anchors.set(e.id,e.sceneId)
      subjects.set(subjectKey,e.sceneId)
    }
    const key=JSON.stringify([frame,e.sender,e.label,e.sceneId??norm(e.subject),e.stance,e.stance==='support'?'':e.id])
    const first=merged.get(key)
    if(!first) {
      const copy={...e}
      merged.set(key,copy)
      sources.set(copy,new Set(e.sourceIds))
    } else {
      for(const id of e.sourceIds) sources.get(first)!.add(id)
    }
  }
  const events=[...merged.values()]
  for(const event of events) event.sourceIds=[...sources.get(event)!]
  const hits=events.filter(e=>e.stance==='support')
  return {events,hits,accepted:supported.length,merged:behavior?distinct(hits.map(e=>e.sceneId??e.id)):hits.length,
    rejected:ordered.filter(e=>e.stance==='counter').length,
    uncertain:ordered.filter(e=>e.stance==='unclear').length}
}

// Keep early and late material and each topic/speaker represented in the
// writing brief. All evidence stays available in the private event index.
export function exemplars(hits:ResearchEvent[],max:number) {
  if(max<=0) return []
  if(max===1) return hits.slice(0,1)
  if(hits.length<=max) return hits
  const selected=new Set<ResearchEvent>([hits[0],hits[hits.length-1]])
  const seen=new Set<string>()
  for(const e of hits) {
    const key=e.sender+'-'+e.label
    if(!seen.has(key)) {seen.add(key);selected.add(e)}
    if(selected.size>=max) break
  }
  const remaining=hits.filter(e=>!selected.has(e))
  const n=max-selected.size
  for(let i=0;i<n;i++) selected.add(remaining[Math.floor((i+.5)*remaining.length/n)])
  return [...selected].sort((a,b)=>a.at.localeCompare(b.at))
}

function topicResult(skill:ReturnType<typeof effectiveSkill>,rows:Message[],hits:ResearchEvent[],local:boolean,all:ResearchEvent[]):ResearchResult {
  const behavior=!local && skill.intent==='behavior'
  const scenes=behavior?[...new Map(hits.map(e=>[e.sceneId??e.id,e])).values()]:hits
  const total=scenes.length, nDays=days(scenes)
  const labels=behavior?skill.dimensions.map(d=>d.name):[...new Set(hits.map(e=>e.label))]
  const actors:Side[]=skill.focus==='both'?['self','other']:[skill.focus]
  const groups=labels.map(label=>({label,items:hits.filter(e=>e.label===label)}))
    .sort((a,b)=>b.items.length-a.items.length)
  const small=total<3
  const what=local?'字面命中':behavior?'相像的事':'相关记录'
  const noun=local||!behavior?'条':'件'
  const revisited=local?0:returningSubjects(hits).length
  const charts:ResearchChart[]=[]
  const metrics:ResearchResult['metrics']=[{label:what,value:total+' '+noun}]
  const sections:ResearchResult['sections']=[]
  if(!small) {
    metrics.push({label:'涉及天数',value:nDays+' 天'})
    if(behavior) metrics.push({label:'找到相似点',value:groups.filter(g=>g.items.length>0).length+' 项',detail:'共考察 '+groups.length+' 项特征'},
      {label:'不像的地方',value:all.filter(e=>e.stance==='counter').length+' 条',detail:'单独记录反例'})
    else if(!local && researchFamily(skill)==='preference')metrics.push({label:'聊过的偏好类型',value:labels.length+' 类'},{label:'跨日重复提到',value:revisited+' 个'})
    else if(!local) {
      const dates=new Map<string,Set<Side>>()
      for(const e of hits){
        const day=e.at.slice(0,10)
        if(!dates.has(day))dates.set(day,new Set())
        dates.get(day)!.add(e.sender)
      }
      if(actors.length===2)metrics.push({label:'两人都提到的日子',value:[...dates.values()].filter(s=>s.size===2).length+' 天',
        detail:'当天双方各有相关记录'})
      if(skill.intent==='study')metrics.push({label:'跨日再次提到的对象',value:revisited+' 个',detail:'按发言人和对象分别去重，不代表实际参与次数'})
      else metrics.push({label:'最常聊的内容',value:groups[0].label,detail:groups[0].items.length+' 条相关记录'})
    }
    else for(const s of actors) metrics.push({label:sideName[s]+'发出',value:count(hits,s)+' 条'})
    if(groups.length>1) {
      charts.push({type:behavior||skill.chart==='line'?'paired':skill.chart,
        title:behavior?'哪些地方像'+skill.anchor+'？':'我们各自在聊什么',labels:groups.map(g=>g.label),
        series:actors.map(side=>({name:sideName[side],values:groups.map(g=>count(g.items,side))})),
        unit:noun,caption:behavior?'一件事可以同时符合几项特征。每项单独计数，合计可能多于实际发生的事。':'按发言人分别统计。一段对话如果聊到了几件事，会分别记在对应话题里。'})
    }
    if(nDays>1) {
      const dayKey=(at:string)=>Date.parse(at.slice(0,10)+'T00:00:00Z')/86400000
      const start=dayKey(scenes[0].at), last=dayKey(scenes.at(-1)!.at)
      const width=Math.max(1,Math.ceil((last-start+1)/10))
      const labels=Array.from({length:Math.floor((last-start)/width)+1},(_,i)=>{
        const stamp=new Date((start+i*width)*86400000).toISOString()
        return stamp.slice(last-start>365?2:5,10).replaceAll('-','/')
      })
      const series=actors.map(side=>{
        const values=labels.map(()=>0)
        for(const hit of scenes) if(hit.sender===side) values[Math.floor((dayKey(hit.at)-start)/width)]++
        return {name:sideName[side],values}
      })
      charts.push({type:skill.chart==='bar'?'bar':'line',title:behavior?'这些事发生在什么时候':'哪段时间聊得最多',labels,series,unit:noun,
        caption:'从首次提及到最后一次提及，每 '+width+' 天一组，横轴为每组的第一天。没有文字记录的时段无法判断。'})
    }
    if(groups.length && !local) {
      const top=groups[0]
      sections.push({heading:'从哪些细节里看出来',paragraphs:['这段时间里，记录最多的一类是「'+top.label+'」，有 '+top.items.length+' 件，分布在 '+days(top.items)+' 天。每件事都能在个人版里回看当时的上下文。']})
    }
    sections.push({heading:local?'哪些话里出现过检索词':'隔了几天又谈起',paragraphs:[
      local?'按文字匹配，'+actors.map(s=>sideName[s]+'发出 '+count(hits,s)+' 条').join('，')+'。只有回到当时的语境里，才能看出是在说自己、提问还是转述。':
        revisited?'按发言人分别看，有 '+revisited+' 个对象在不同日期反复出现。提到同一件事，前后态度可能不同，值得把那几段话放在一起看。':
          '目前没有发现同一个人在不同日期再次谈到同名对象的记录。单次表态、当下选择和长期习惯需要分开读。']})
  } else {
    sections.push({heading:total?'先回到当时那段话':'本次能确认的范围',paragraphs:[
      total?'这段记录只留下 '+total+' '+noun+'相关线索。'+(local?'文字相同也可能说的是另一件事。':'目前涉及的维度有「'+labels.join('」「')+'」。')+'材料有限，暂时无法判断是否经常出现。':
      local?'这些检索词没有找到相关文字。可以改用深度分析，连同省略和上下文一起读。':'在这段文字中，未找到符合证据标准的事件。线下经历、语音和图片内容仍然未知。']})
  }
  const byId=new Map(rows.map(m=>[m.id,m]))
  const evidence=exemplars(scenes,6).map(e=>({id:e.id,at:e.at,sender:e.sender,label:e.label,text:byId.get(e.id)!.text}))
  const grouping=skill.grouping==='day'?'同一天':skill.grouping==='episode'?'同一轮会话（静默满 '+skill.gapMinutes+' 分钟另起一轮）':'同一条消息'
  if(behavior) {
    const anchor=skill.anchor
    const who=skill.focus==='self'?'我':skill.focus==='other'?'你':'我们'
    const counter=all.filter(e=>e.stance==='counter')
    const items=groups.filter(g=>g.items.length)
    const examples=exemplars(scenes,3)
    return {title:who+'到底像不像'+anchor+'？',metrics,charts,evidence,caseStudy:small,references:[],
      abstract:total?'翻完这段聊天，我找出了 '+total+' 件有点像'+anchor+'的事。最常见的是「'+items[0].label+'」。':
        '这回我没找到能把'+who+'比作'+anchor+'的具体举动。光看一个名字，可没法给人下结论。',
      sections:[{heading:total?'最像的几个瞬间':'这次先不下结论',paragraphs:total?examples.map(e=>e.reason):['要说像，得拿得出当时发生了什么。现有文字还不够。']},
        ...(counter.length?[{heading:'也有不像的时候',paragraphs:counter.slice(0,2).map(e=>e.reason)}]:[])],
      conclusion:!total?'凭这段聊天，还看不出'+who+'像'+anchor+'。':small?'偶尔有那么一点像'+anchor+'。要说天天如此，我可没证据。':'说'+who+'像'+anchor+'，我最先想到的还是「'+items[0].label+'」这件事。',
      table:{title:'把相像和不像的地方放在一起',headers:['观察的特征',...actors.map(s=>sideName[s]+' · 相似'),'反例','涉及天数'],
        rows:small?[]:groups.map(g=>[g.label,...actors.map(s=>String(count(g.items,s))),String(counter.filter(e=>e.label===g.label).length),String(days(g.items))])},
      method:'把'+anchor+'当作朋友间的比喻，按方案中的具体举动寻找相似点和反例。'+grouping+'中同一人的同一件事只计一次，不同特征可重叠。单独提到名字不算。',
      limitations:'只看有文字的对话。角色特征来自这次提问和方案，聊天里的玩笑不能当成人格测验。'}
  }
  return {title:skill.name,metrics,sections,charts,evidence,
    abstract:local?'在选区内找到 '+total+' 条含有检索词的消息。只记录文字出现的地方，尚未复核语境。':
      '从 '+nDays+' 天的对话里，找出 '+total+' 条有原话可查的记录。'+(small?'以下只讨论这些个案。':''),
    table:{title:'各类记录与出现天数',headers:['聊到的内容',...actors.map(s=>sideName[s]+' · '+noun),'天数'],
      rows:small||local?[]:groups.map(g=>[g.label,...actors.map(s=>String(count(g.items,s))),String(days(g.items))])},
    method:local?'按关键词匹配并排除指定词，每条消息只计一次。没有进行语境复核。':
      '按对话顺序阅读，结合相邻消息确认是谁在说什么。'+grouping+'内同一个人围绕同一对象的同类说法只记一次。一段对话可以涉及多个话题，条数不能当作实际发生的次数。反例与待确认记录不计入。'+(small?'少于三条时只讨论个案。':''),
    limitations:'这里只能核对文字。不同叫法可能指向同一件事，也可能有遗漏。'+(skill.intent==='reference'?'提到某个名字，不一定是在用它称呼对方。':'同一件事反复被提起，也可能只是还没聊完。'),
    conclusion:small?'这些线索只说明当时说过什么，先把它留在当时。':'把相隔很久的几段对话放回原来的日子，就能看见每一次提起时各自在意的细节。',
    caseStudy:small,references:[]}
}
export function buildStudy(input:ResearchSkill,rows:Message[],raw:Extraction[]|undefined,coverage:ResearchCoverage,keywords:number[]=[]):ResearchResult {
  const skill=effectiveSkill(input),local=raw===undefined
  const merged=mergeObservations(skill,rows,raw??[])
  if(!local) Object.assign(coverage,{accepted:merged.accepted,merged:merged.merged,rejected:merged.rejected,uncertain:merged.uncertain})
  const matches=skill.kind==='topic' && local ? keywords.map((i):ResearchEvent=>{
    const {id,sender,at}=rows[i]
    return {id,sender,at,sourceIds:[id],label:'字面命中',subject:'检索词',reason:'未经模型复核的字面匹配。',stance:'support'}
  }) : merged.hits
  const result=skill.kind==='topic'?topicResult(skill,rows,matches,local,merged.events):analyzeResearch(skill,rows,raw)
  if(local && skill.kind==='topic') {
    result.events=matches
    coverage.accepted=coverage.merged=matches.length
  }
  if(!local) {
    result.events=merged.events
    result.materials=storyMaterials(rows,merged.events,skill)
    if (skill.kind!=='topic' && merged.hits.length<3) result.caseStudy=true
  }
  result.coverage=coverage
  return result
}
