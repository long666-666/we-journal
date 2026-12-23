import type { Message } from '../types'
import type { PortraitHint } from '../contactEvents'
import type { JournalSection } from '../../features/journal/draft'
import type { PortraitMemory } from './memory'

export const clean=(s:string)=>s.replace(/wxid_[a-z0-9_-]+|(?:https?:\/\/|www\.)[^\s，。！]+|[\w.+-]+@[\w.-]+\.\w+|(?<!\d)\d{17}[\dx](?!\d)|(?:\+?86[- ]?)?1[3-9]\d{9}/giu,'〔隐去〕').replace(/\s+/gu,' ').trim()
const skip=new Set(['我的','我们','这个','那个','之前','自己','今天','明天','时候','一起','最近','那个','你们','什么','怎么','不是','一个','就是','你说','一句','那天','后来','一直','还在','好友','聊天','两个','已经','对方','他们','没有','现在','可以'])
function tokens(text:string) {
  const result=new Set<string>()
  for(const word of text.toLowerCase().match(/[a-z0-9+#]{2,}|[\u3400-\u9fff]{2,}/g)??[]) {
    if(/^[a-z0-9+#]/.test(word)) result.add(word)
    else for(let i=1;i<word.length;i++){
      const token=word.slice(i-1,i+1)
      if(!skip.has(token)) result.add(token)
    }
  }
  return result
}
function relevance(m:PortraitMemory,keys:Set<string>) {
  let score=0
  for(const term of tokens(m.title)) if(keys.has(term)) score+=4
  for(const term of tokens(m.description)) if(keys.has(term)) score++
  return score
}
const day=(m:PortraitMemory)=>m.last||m.first
const newer=(a:PortraitMemory,b:PortraitMemory)=>Number(b.locked)-Number(a.locked)||day(b).localeCompare(day(a))

const casting=/^我\/self：性别(男|女|未确定)[^。]*。好友\/other：性别(男|女|未确定)/
export function writingHints(memories:PortraitMemory[],messages:Message[],end:string,base=''):PortraitHint[] {
  const roles=casting.exec(base)
  const pronouns:PortraitHint[]=[]
  if(roles && (roles[1]!=='未确定'||roles[2]!=='未确定')) {
    pronouns.push({kind:'fact',subject:'both',title:'双方的称谓',status:'ongoing',first:'',last:'',locked:true,
      description:'我（self）性别'+roles[1]+'，好友（other）性别'+roles[2]+'。未确定时用中性称呼。'})
  }
  const available=memories.filter(m=>m.forWriting && !m.gender && day(m)<=end)
  if(available.length+pronouns.length>200) {
    const keys=new Set<string>()
    for(const row of messages) for(const term of tokens(row.text)) keys.add(term)
    const score=new Map(available.map(m=>[m,(m.locked?30:0)+(m.kind==='fact'||m.kind==='relationship'?5:0)+relevance(m,keys)]))
    available.sort((a,b)=>score.get(b)!-score.get(a)!||newer(a,b))
  }
  return pronouns.concat(available.slice(0,200-pronouns.length).map(({kind,subject,title,description,status,first,last,locked})=>({
    kind,subject,title:clean(title),description:clean(description),status,first,last,locked,
  })))
}

const state={ongoing:'持续中',happened:'已发生',unknown:'未确认',cancelled:'已取消',joke:'玩笑',past:'已过时'}
const types={fact:'自述或记录',impression:'印象',relationship:'相处',event:'经历',plan:'计划',joke:'梗',interest:'兴趣'}
const who={self:'我',other:'好友',both:'双方'}
const facts=new Set(['身份与学业','当时的发型','眼镜'])

export function sceneDay(section:{entries:readonly {date:string}[]}) {
  return section.entries.map(e=>e.date).filter(d=>/^\d{4}-\d{2}-\d{2}$/.test(d)).sort()[0]||''
}

// The scrapbook and the galaxy use the same dated, purpose-limited facts.
// Resolve conflicts before testing permissions so hiding the current record
// cannot accidentally bring a previous description back into the picture.
export function visualProfile(base:string,memories:PortraitMemory[],date:string) {
  const roles=casting.exec(base)
  const seen=new Set<string>()
  const eligible=memories.filter(m=>!m.gender && day(m)<=date)
    .sort(newer).filter(m=>{
      if(m.kind==='event')return m.forImage&&m.status!=='past'&&m.status!=='cancelled'
      const key=m.subject+'|'+m.kind+'|'+m.title
      if(seen.has(key))return false
      seen.add(key)
      return m.forImage&&m.status!=='past'&&m.status!=='cancelled'
    })
  return {self:roles?.[1]??'未确定',other:roles?.[2]??'未确定',eligible}
}

export function sceneContext(base:string,memories:PortraitMemory[],section:JournalSection) {
  const {self,other,eligible}=visualProfile(base,memories,sceneDay(section))
  const keywords=tokens([section.title,...section.entries.map(e=>e.text),section.accentText].join(' '))
  const personal=(m:PortraitMemory)=>m.source==='local' && m.kind==='fact' && facts.has(m.title)
  const role=(subject:'self'|'other',sex:string)=>['性别'+sex,...eligible.filter(m=>personal(m)&&m.subject===subject).map(m=>clean(m.description))].join('，')
  const lead=casting.test(base)?'我/self：'+role('self',self)+'。好友/other：'+role('other',other)+'。':base
  let remaining=980-lead.length
  const chosen:string[]=[]
  const ranked=eligible.filter(m=>!personal(m)).map(m=>({m,score:relevance(m,keywords)}))
    .filter(({m,score})=>score || m.kind==='fact'||m.kind==='relationship')
    .sort((a,b)=>b.score-a.score||newer(a.m,b.m))
  for(const {m} of ranked) {
    const note=clean([who[m.subject],types[m.kind],state[m.status],day(m),m.title,m.description].filter(Boolean).join(' · '))
    if(note.length>remaining) continue
    chosen.push(note);remaining-=note.length+1
    if(chosen.length===5) break
  }
  return chosen.length?lead+'\n相关背景（仅用于理解本章）：\n'+chosen.join('\n'):lead
}
