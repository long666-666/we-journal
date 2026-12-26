import { hasChatText, isSystemMessage } from '../editorialMessages'
import type { Message } from '../types'
import type { AnalysisKey, FindingTable, ResearchReport, ResearchResult, ResearchSkill, ResearchEvent, ResearchMetric, StudyGraphic, StudyLayout, StudyMoment } from './types'

type Side='self'|'other'
type Selection={contactId:string;start:string;end:string}
const actors:Side[]=['self','other']
const who={self:'我',other:'对方'}
const num=(n:number)=>new Intl.NumberFormat('zh-CN',{maximumFractionDigits:1}).format(n)
const frac=(n:number,d:number)=>d?Math.round(1000*n/d)/10:0
const pct=(n:number,d:number)=>num(frac(n,d))+'%'
const series=(name:string,values:number[])=>({name,values})
const measure=(label:string,value:string):ResearchMetric=>({label,value})
const total=(values:number[])=>values.reduce((a,b)=>a+b,0)
const maxAt=(a:number[])=>a.indexOf(Math.max(...a))
const day=(date:string)=>Date.parse(date.slice(0,10)+'T00:00:00Z')/86400000
const iso=(d:number)=>new Date(d*86400000).toISOString().slice(0,10)
const seconds=(at:string)=>Date.parse(at+'Z')/1000
const period=(a:string,b:string)=>seconds(b)-seconds(a)
const dateLabel=(s:string)=>Number(s.slice(5,7))+' 月'+(s.length>7?' '+Number(s.slice(8))+' 日':'')
const take=(xs:number[],q:number)=>{
  const p=(xs.length-1)*q,i=Math.floor(p)
  return Math.round((xs[i]+(xs[Math.ceil(p)]-xs[i])*(p-i))*10)/10
}
const summarize=(xs:number[])=>[0,.25,.5,.75,1].map(q=>take(xs,q))
export const durationText=(n:number)=>n<60?num(n)+' 秒':Math.floor(n/60)+' 分'+(n%60?' '+num(n%60)+' 秒':'钟')
const permitted=(s:ResearchSkill)=>s.kind==='topic'&&!s.dimensions?.some(d=>d.name==='本人自述')&&
  !/本人自述|明确自述|性取向|情感状态|恋爱状态|是否单身|有没有对象/.test(s.goal)

function checkedRows(rows:readonly Message[],scope:Selection,events:ResearchEvent[],total?:number){
  if(!rows.length)return []
  const items=rows.filter(m=>m.contactId===scope.contactId&&m.at.slice(0,10)>=scope.start&&m.at.slice(0,10)<=scope.end&&!isSystemMessage(m))
    .sort((a,b)=>a.at.localeCompare(b.at))
  if(total!==undefined&&items.length!==total)return []
  const keys=new Map(items.map(m=>[m.id,m]))
  if(keys.size!==items.length||events.some(e=>keys.get(e.id)?.at!==e.at||keys.get(e.id)?.sender!==e.sender))return []
  return items.filter(hasChatText)
}

// Adjacent *cited* lines may omit a follow-up from the same speaker. Reject
// intervening changes of speaker. Publish only the spacing of the extracts.
function makeMoments(result:ResearchResult,events:ResearchEvent[],rows:Message[]):StudyMoment[] {
  const moments:(StudyMoment&{score:number})[]=[]
  const byId=new Map(rows.map((m,i)=>[m.id,i]))
  const attached=new Map<string,string[]>()
  for(const e of events)attached.set(e.id,[...(attached.get(e.id)??[]),...e.sourceIds])
  for(const [chapter,c] of (result.investigation?.chapters??[]).entries()){
    const linked=new Set([...c.points.map(p=>p.id),...c.ids.flatMap(id=>attached.get(id)??[])])
    const indexes=[...linked].map(id=>byId.get(id)).filter((i):i is number=>i!==undefined).sort((a,b)=>a-b)
    for(let j=1;j<indexes.length-1;j++){
      const [left,i,right]=indexes.slice(j-1,j+2)
      const a=rows[left],b=rows[i],d=rows[right]
      if(a.sender!==d.sender||b.sender===a.sender||right-left>5)continue
      if(rows.slice(left+1,i).some(m=>m.sender!==a.sender)||rows.slice(i+1,right).some(m=>m.sender!==b.sender))continue
      const gap=period(a.at,b.at),next=period(b.at,d.at)
      if(gap<1||next<1||gap>180||next>180)continue
      const guess=/盲猜|我猜|让我猜|猜一[下个]/.test(b.text)
      const score=(guess?20:0)+Number(c.ids.includes(d.id))*3+Number(c.ids.includes(b.id))*2+Number(/[?？]/.test(b.text))
      moments.push({chapter,turns:[{sender:a.sender,seconds:0},{sender:b.sender,seconds:gap},{sender:d.sender,seconds:next}],
        crossedMidnight:day(a.at)!==day(d.at),guess,score})
    }
  }
  return moments.sort((a,b)=>b.score-a.score).slice(0,1).map(({score:_score,...m})=>m)
}

// A reply is operationally the first text of the opposite speaker following
// a run of texts containing a relevant anchor. No duplicate denominator for
// several anchors in a run. Only complete follow-up windows are used.
function replyData(rows:Message[],events:ResearchEvent[],scope:Selection) {
  const supported=new Set(events.map(e=>e.id))
  const groups:Record<Side,{all:number;delays:number[]}>={self:{all:0,delays:[]},other:{all:0,delays:[]}}
  const horizon=Math.min(seconds(scope.end+'T23:59:59'),seconds(rows.at(-1)!.at))
  let relevant=false
  for(let i=0;i<rows.length;i++){
    const line=rows[i],next=rows[i+1]
    if(supported.has(line.id))relevant=true
    if(next?.sender===line.sender&&period(line.at,next.at)<1800)continue
    if(relevant&&horizon-seconds(line.at)>=1800){
      const g=groups[line.sender==='self'?'other':'self']
      g.all++
      if(next&&next.sender!==line.sender){
        const delay=period(line.at,next.at)
        if(delay>=0&&delay<=1800)g.delays.push(delay)
      }
    }
    relevant=false
  }
  return groups
}

// A finding is attached to its cited chapter, even when a short case has too
// few observations for a plot. Derive dates from local messages, never prose.
function chapterFindings(result:ResearchResult,scope:Selection):FindingTable[]{
  const tables:FindingTable[]=[]
  for(const [chapter,c] of (result.investigation?.chapters??[]).entries()){
    if(!c.facts?.length)continue
    const points=new Map(c.points.map(p=>[p.id,p.at]))
    const groups=new Map<string,{subject:string;finding:string;ids:Set<string>}>()
    for(const fact of c.facts){
      const subject=fact.subject.trim(),finding=fact.finding.trim()
      if(!subject||!finding||!fact.sourceIds.length||!fact.sourceIds.every(id=>{
        const at=points.get(id)
        return at&&Number.isFinite(seconds(at))&&at.slice(0,10)>=scope.start&&at.slice(0,10)<=scope.end
      }))continue
      const key=JSON.stringify([subject,finding])
      const group=groups.get(key)??{subject,finding,ids:new Set<string>()}
      fact.sourceIds.forEach(id=>group.ids.add(id))
      groups.set(key,group)
    }
    // A single observation reads better in the paragraph itself.
    if(groups.size<2)continue
    const rows=[...groups.values()].map(({subject,finding,ids})=>{
      const sourceIds=[...ids].sort((a,b)=>points.get(a)!.localeCompare(points.get(b)!))
      return {subject,finding,dates:sourceIds.map(id=>points.get(id)!.slice(0,10)),sourceIds}
    })
    tables.push({chapter,rows})
  }
  return tables
}

export function buildLayout(skill:ResearchSkill,result:ResearchResult,scope:Selection,rows:readonly Message[]=[]):StudyLayout|undefined{
  if(!permitted(skill)||result.investigation?.insufficient)return
  const layout=buildStatistics(skill,result,scope,rows)
  const findings=chapterFindings(result,scope)
  if(!findings.length)return layout
  return {...(layout??{figures:[],tables:[],moments:[]}),findings}
}

function buildStatistics(skill:ResearchSkill,result:ResearchResult,scope:Selection,rows:readonly Message[]):StudyLayout|undefined{
  if(!permitted(skill)||result.caseStudy||result.investigation?.insufficient||!result.events?.length)return
  const valid=result.events.filter(e=>!e.outsideTopic&&e.stance==='support'&&e.at.slice(0,10)>=scope.start&&
    e.at.slice(0,10)<=scope.end&&Number.isFinite(seconds(e.at))&&actors.includes(e.sender)).sort((a,b)=>a.at.localeCompare(b.at))
  const seen=new Set<string>()
  const hits=skill.intent==='behavior'?valid.filter(e=>{
    const scene=e.sceneId??e.id
    if(seen.has(scene))return false
    seen.add(scene)
    return true
  }):valid
  if(hits.length<4||valid.length!==result.events.filter(e=>!e.outsideTopic&&e.stance==='support').length)return
  const texts=checkedRows(rows,scope,hits,result.coverage?.total??('messageCount' in result&&typeof result.messageCount==='number'?result.messageCount:undefined))
  const first=hits[0].at,last=hits.at(-1)!.at,span=day(last)-day(first)+1
  const figures:StudyGraphic[]=[],tables:StudyLayout['tables']=[]
  const add=(g:StudyGraphic)=>figures.push(g)
  const sides=actors.map(side=>hits.filter(e=>e.sender===side))
  const two=sides.every(s=>s.length>0)
  const labels=[...new Set(hits.map(e=>e.label))].sort((a,b)=>hits.filter(e=>e.label===b).length-hits.filter(e=>e.label===a).length)
  const dates=new Map<string,[number,number]>()
  const byMonth=new Map<string,number>()
  const hours=Array<number>(12).fill(0)
  for(const hit of hits){
    const d=hit.at.slice(0,10),m=d.slice(0,7)
    if(!dates.has(d))dates.set(d,[0,0])
    dates.get(d)![hit.sender==='self'?0:1]++
    byMonth.set(m,(byMonth.get(m)??0)+1)
    hours[Math.floor(Number(hit.at.slice(11,13))/2)]++
  }
  const points=[...dates.values()]
  const shared=points.filter(([a,b])=>a&&b).length
  const mine=points.filter(([a,b])=>a&&!b).length,other=dates.size-shared-mine
  const distinct=new Set(hits.map(e=>e.id)).size
  const noun=skill.intent==='behavior'?'件':'条'
  const observed=result.mode==='local'?'含检索词的消息':'相关记录'
  if(byMonth.size>1 && span<365*30){
    const months:string[]=[]
    for(let d=Date.parse(first.slice(0,7)+'-01T00:00:00Z');d<=day(last)*86400000;){
      const date=new Date(d);months.push(date.toISOString().slice(0,7));d=date.setUTCMonth(date.getUTCMonth()+1)
    }
    const counts=months.map(m=>byMonth.get(m)??0)
    const high=maxAt(counts),peak=months[high],lead=peak.slice(0,4)+' 年 '+dateLabel(peak)
    const values=counts[high],tied=counts.filter(n=>n===values).length
    const label=tied>1?tied+' 个月并列最多，每月 '+values+' '+noun+'。':lead+'聊得最多，留下 '+values+' '+noun+observed+'。'
    const active=months.map(m=>[...dates.keys()].filter(d=>d.startsWith(m)).length)
    const often=maxAt(active)
    const monthName=(i:number)=>(months[high].slice(0,4)===months[often].slice(0,4)?'':months[i].slice(0,4)+' 年 ')+dateLabel(months[i])
    const note=tied===1&&active[often]>active[high]&&active.filter(n=>n===active[often]).length===1?
      '换个问法，答案就变了。要问哪个月聊得最勤，得数数我们有多少天提过这件事。'+monthName(high)+'的 '+values+' '+noun+
      '集中在 '+active[high]+' 天里。'+(often>high?'到了 ':'回头看 ')+monthName(often)+'，一共 '+counts[often]+' '+noun+'，却分散在 '+active[often]+' 天里。':undefined
    if(months.length<=36)add({key:'months',kind:'area',title:'哪几个月，我们最常聊起这件事？',
      labels:months.map(m=>m.slice(2).replace('-','/')),unit:noun,series:[series(observed,counts)],insight:label,
      caption:'从首次到最后一次提及，按自然月统计。数值为零的月份没有找到相关文字。',note,measures:[measure('单月最多',values+' '+noun)]})
    const ranks=months.map((m,i)=>({m,n:counts[i]})).filter(row=>row.n).sort((a,b)=>b.n-a.n).slice(0,4)
    if(ranks.length>=3)tables.push({title:'聊得最多的几个月',headers:['月份','记录','提及日','最常聊的内容'],rows:ranks.map(({m,n})=>{
      const group=hits.filter(e=>e.at.startsWith(m))
      const counts=labels.map(label=>group.filter(e=>e.label===label).length)
      return [m.replace('-',' / '),String(n),new Set(group.map(e=>e.at.slice(0,10))).size+' 天',labels[maxAt(counts)]]
    })})
  }
  if(two && dates.size>=4) {
    add({key:'shared',kind:'waffle',title:'有多少天，我们都聊到了它？',labels:['只有我','我们都提到','只有你'],
      series:[series('天数',[mine,shared,other])],unit:'天',insight:dates.size+' 天里，有 '+shared+' 天我们都提到了它。',
      caption:'按同一自然日内的发言人分组。两个人都提到，可能发生在不同轮对话里。',
      measures:[measure('仅我提及',mine+' 天'),measure('双方提及',shared+' 天'),measure('仅对方提及',other+' 天')]})
    if(dates.size>=10 && new Set(points.map(p=>p.join(','))).size>=5){
      const together=points.filter(([a,b])=>a&&b)
      const totals=points.map(([a,b])=>a+b),myCounts=points.map(([a])=>a)
      const busy=maxAt(totals),myBest=maxAt(myCounts),peak=totals[busy]
      const note=busy!==myBest&&myCounts.filter(n=>n===myCounts[myBest]).length===1&&totals.filter(n=>n===peak).length===1?
        '我说得最多的那天，我有 '+points[myBest][0]+' '+noun+'，你有 '+points[myBest][1]+' '+noun+'。把两个人的记录加起来，最热闹的却是另一天。那天我 '+points[busy][0]+' '+noun+'，你 '+points[busy][1]+' '+noun+'。':undefined
      add({key:'activity',kind:'scatter',title:'我聊得多的日子，你呢？',labels:['我','你'],series:[],points,unit:noun,
        insight:'最热闹的一天合计有 '+peak+' '+noun+observed+'。',note,caption:'只画至少一方提到这个话题的日子，重叠处颜色更深。'+(together.length?'拟合线只描述这些天。':'没有同日提及的记录。'),
        measures:[measure('单日合计最多',peak+' '+noun)]})
    }
  }
  if(span>=12 && span<=740 && dates.size>=5) {
    const labels=Array.from({length:span},(_,i)=>iso(day(first)+i))
    const values=labels.map(d=>total(dates.get(d)??[]))
    let streak=0,longest=0,finish=0
    values.forEach((v,i)=>{streak=v?streak+1:0;if(streak>longest){longest=streak;finish=i}})
    add({key:'calendar',kind:'calendar',title:'把这些日子放回日历里',labels,series:[series(observed,values)],unit:noun,
      insight:longest>1?'从 '+dateLabel(labels[finish-longest+1])+'起，连续 '+longest+' 天都聊到了这个话题。':'每次再提起，中间都至少隔了一天。',
      caption:'一格代表一天，颜色越深，相关记录越多。只画首次和最后一次提及之间的日子。',
      measures:[measure('连续提及最长',longest+' 天')]})
  }
  if(hits.length>=12 && hours.filter(Boolean).length>=3){
    const i=maxAt(hours),labels=hours.map((_,k)=>String(k*2).padStart(2,'0'))
    add({key:'hours',kind:'histogram',title:'一天里，什么时候聊得最多？',labels,unit:noun,series:[series('相关记录',hours)],
      insight:labels[i]+' 点到 '+(i*2+2)+' 点之间，有 '+hours[i]+' '+noun+observed+'。',caption:'按发言时间分组，每根柱子代表两个小时，下面标的是起始时间。',
      measures:[measure('最密集的两小时时段内累计',hours[i]+' '+noun)]})
  }
  if(skill.intent==='behavior'){
    const traits=[...new Set([...(skill.dimensions??[]).map(d=>d.name),...valid.map(e=>e.label)])]
    const counts=traits.map(label=>({label,n:new Set(valid.filter(e=>e.label===label).map(e=>e.sceneId??e.id)).size}))
      .sort((a,b)=>b.n-a.n)
    if(counts.length>=2&&counts.length<=8){
      const sides=actors.filter(side=>valid.some(e=>e.sender===side))
      add({key:'comparison',kind:'rank',title:'哪些地方像'+(skill.anchor||'这个角色')+'？',unit:'件',
        labels:counts.map(row=>row.label),series:sides.map(side=>series(who[side],counts.map(({label})=>
          new Set(valid.filter(e=>e.sender===side&&e.label===label).map(e=>e.sceneId??e.id)).size))),
        insight:'在 '+hits.length+' 件事里，有 '+counts[0].n+' 件提到了「'+counts[0].label+'」。',
        caption:'每项特征分别计数。一件事可以同时符合几项特征，不能直接把各项加起来。'})
    }
  }
  if(labels.length>=2 && labels.length<=8 && skill.intent!=='behavior'){
    const values=labels.map(label=>hits.filter(e=>e.label===label).length)
    add({key:'comparison',kind:'rank',title:'什么话题最常被提起？',unit:noun,labels,
      series:[series(observed,values)],insight:'「'+labels[0]+'」有 '+values[0]+' '+noun+'，占全部记录的 '+pct(values[0],hits.length)+'。',
      caption:'按归类后的记录数排列。同一段对话可能谈到几个不同话题。'})
    if(sides.every(s=>s.length>=5)){
      const counts=sides.map(s=>labels.map(label=>s.filter(e=>e.label===label).length))
      const shares=counts.map((group,i)=>group.map(n=>frac(n,sides[i].length)))
      const reversed=labels.findIndex((_,i)=>(counts[0][i]-counts[1][i])*(shares[0][i]-shares[1][i])<0)
      const index=reversed<0?0:reversed
      const a=shares[0][index],b=shares[1][index]
      const more=counts[0][index]>counts[1][index]?0:1
      const speakers=['我','你']
      const note=reversed>=0?'单看「'+labels[index]+'」，'+speakers[more]+'比'+speakers[1-more]+'多了 '+Math.abs(counts[0][index]-counts[1][index])+' '+noun+
        '。可要是分别翻看我们各自的记录，'+speakers[1-more]+'聊到它的比例反而更高。一个问的是谁说得多，一个问的是谁更常说到它。':undefined
      add({key:'mix',kind:'balance',title:'这几类话题，各占我们聊天的几成？',labels,unit:'%',
        series:shares.map((vs,i)=>series(i?'你':'我',vs)),
        insight:'拿「'+labels[index]+'」来说，我的 '+sides[0].length+' '+noun+'里有 '+counts[0][index]+' '+noun+'（'+a+'%），你的 '+sides[1].length+' '+noun+'里有 '+counts[1][index]+' '+noun+'（'+b+'%）。',
        caption:'按各自的相关记录总数计算占比。',note,
        measures:[measure('我 · '+labels[index]+'在本人记录中的占比',a+'%'),measure('对方 · '+labels[index]+'在本人记录中的占比',b+'%')]})
    }
    if(span>12&&dates.size>=8&&hits.length>=30){
      const units=[...dates.keys()]
      const cut=units[Math.floor(units.length/2)]
      const halves=[hits.filter(e=>e.at.slice(0,10)<cut),hits.filter(e=>e.at.slice(0,10)>=cut)]
      if(halves.every(s=>s.length>=10)){
        const shares=halves.map(s=>labels.map(label=>frac(s.filter(e=>e.label===label).length,s.length)))
        const diffs=shares[0].map((v,i)=>Math.abs(v-shares[1][i]))
        const most=maxAt(diffs)
        if(diffs[most]>=1)add({key:'shift',kind:'slope',title:'后来，我们更常聊什么？',labels,unit:'%',
          series:[series('前 '+Math.floor(units.length/2)+' 个提及日',shares[0]),series('后 '+Math.ceil(units.length/2)+' 个提及日',shares[1])],
          insight:'变化最大的是「'+labels[most]+'」，从 '+shares[0][most]+'% 变成 '+shares[1][most]+'%。',
          caption:'将有记录的日子按先后对半分，从 '+cut.replaceAll('-','.')+' 起算后半段。前后各有 '+halves[0].length+'、'+halves[1].length+' '+noun+'记录。'})
      }
    }
    if(skill.grouping!=='day'&&distinct>=10){
      const matrix=labels.map(()=>labels.map(()=>0))
      const byId=new Map<string,Set<string>>()
      for(const e of hits){
        if(!byId.has(e.id))byId.set(e.id,new Set())
        byId.get(e.id)!.add(e.label)
      }
      // Skip anchors with multiple labels, and never count two interpretations
      // of one source sentence as a transition in the conversation.
      const ordered=[...new Map(hits.map(e=>[e.id,e])).values()]
      for(let i=1;i<ordered.length;i++){
        const a=ordered[i-1],b=ordered[i],gap=period(a.at,b.at)
        if(gap<=0||gap>=skill.gapMinutes*60||a.label===b.label||byId.get(a.id)!.size!==1||byId.get(b.id)!.size!==1)continue
        matrix[labels.indexOf(a.label)][labels.indexOf(b.label)]++
      }
      const counts=matrix.flat(),n=total(counts),p=maxAt(counts)
      if(n>=8&&counts.filter(Boolean).length>=3)add({key:'sequence',kind:'flow',title:'我们从什么话题聊到了什么？',labels,unit:'次',
        series:matrix.map((vs,i)=>series(labels[i],vs)),
        insight:'先聊「'+labels[Math.floor(p/labels.length)]+'」，再聊「'+labels[p%labels.length]+'」，这样的转场出现了 '+counts[p]+' 次。',
        caption:'共 '+n+' 次转场。只看相邻且分类明确的相关发言，间隔小于 '+skill.gapMinutes+' 分钟。同类延续和同时发出的消息不计。'})
    }
  }
  if(texts.length&&distinct>=12&&two){
    const groups=replyData(texts,hits,scope)
    const cutoffs=[10,30,60,120,300,600,1800]
    const sides=actors.filter(k=>groups[k].all>=6&&groups[k].delays.length>=4)
    if(sides.length===2){
      const curves=sides.map(k=>{
        const g=groups[k]
        g.delays.sort((a,b)=>a-b)
        return series(k==='self'?'我接话':'你接话',cutoffs.map(c=>frac(g.delays.filter(d=>d<=c).length,g.all)))
      })
      const denominators='我有 '+groups.self.all+' 次接话机会，你有 '+groups.other.all+' 次。'
      const ratio=curves.map(s=>s.values[2])
      add({key:'responses',kind:'curve',title:'说完以后，多久能等到下一句？',unit:'%',
        labels:['10秒','30秒','1分','2分','5分','10分','30分'],series:curves,
        insight:'轮到我时，'+ratio[0]+'% 在一分钟内接话。轮到你时，这个比例是 '+ratio[1]+'%。',
        caption:denominators+'从连续发言的最后一句计时，间隔半小时就另起一轮。只计能观察满半小时的文字，接话可能已换话题。',
        measures:[measure('我在一分钟内接话的比例',ratio[0]+'%'),measure('对方在一分钟内接话的比例',ratio[1]+'%')]})
      const box=sides.map(k=>series(k==='self'?'我接话':'你接话',summarize(groups[k].delays)))
      if(sides.every(k=>groups[k].delays.length>=8)&&box.some(s=>s.values[4]>0)){
        add({key:'spread',kind:'box',title:'平常要等多久？',labels:['最短','下四分位','中位数','上四分位','最长'],series:box,unit:'秒',
          insight:'只看半小时内接上的对话，我的接话时间中位数为 '+durationText(box[0].values[2])+'，你的是 '+durationText(box[1].values[2])+'。',
          caption:'箱体表示中间一半的用时，横线两端是最短和最长用时。未在半小时内接话的轮次不在箱内。'})
      }
      tables.push({title:'换个人接话，要等多久？',headers:['接话人','可观察轮次','1 分钟内','5 分钟内','30 分钟内'],
        rows:sides.map((k,i)=>[i?'你':who.self,String(groups[k].all),...[2,4,6].map(j=>curves[i].values[j]+'%')])})
    }
  }
  const moments=texts.length?makeMoments(result,valid,texts):[]
  if(!figures.length&&!moments.length)return
  return {figures,tables,moments}
}

// Enrich past reports locally, even if the original archive was removed.
// Without the complete message stream only observation-based plots survive.
export function enrichReport(report:ResearchReport,archive:readonly Message[]=[]):ResearchReport{
  if(report.layout){
    if(report.layout.findings||!permitted(report.skill)||report.investigation?.insufficient)return report
    const findings=chapterFindings(report,report)
    return findings.length?{...report,layout:{...report.layout,findings}}:report
  }
  if(!report.events?.length&&!report.investigation?.chapters.some(c=>c.facts?.length))return report
  const layout=buildLayout(report.skill,report,report,archive)
  return layout?{...report,layout}:report
}

// Only individually requested measurements reach the writer. A longer study
// is not a reason to add generic charts. Keep the old third argument for callers.
export function defaultFigures(layout:StudyLayout,skill:ResearchSkill,_chapterCount?:number){
  const available=new Set(layout.figures.map(f=>f.key))
  if(layout.moments.length)available.add('moments')
  return [...new Set<AnalysisKey>(skill.analyses??[])].filter(k=>available.has(k))
}
