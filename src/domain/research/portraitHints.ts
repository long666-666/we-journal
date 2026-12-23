import type { Contact, Message } from '../types'
import type { PortraitMemory } from '../portrait/memory'
import type { ResearchSkill } from './types'
import { canInvestigate } from './investigate'

export type BackgroundChoice={id:string;summary:string}
export type WritingPermission={
  contactId:string; demo:boolean; start:string; end:string; skillKey:string; count:number; loading?:boolean
  refresh:()=>Promise<string[]>
}
const excluded=/性别|男女|男生|女生|男的|女的|男性|女性|男友|女友|恋爱|伴侣|老公|老婆|对象|单身|婚姻|身体|健康|疾病|抑郁|心理诊断|政治|宗教|种族|性向|性取向|同性恋|双性恋|跨性别|性倾向|男同(?!学|事|伴|胞|桌)|女同(?!学|事|伴|胞|桌)|\b(?:gay|lesbian|lgbt\w*|bisexual|queer|homosexual)\b|本人自述|明确自述/iu
const privateText=/地址|住址|宿舍号|学号|身份证|电话|手机号|微信号|账号|邮箱|密码|银行卡|邮编|真实姓名|住在|门牌|定位|坐标|wxid_|@|https?:|www\.|(?:\d[\D]{0,2}){5}|[<>{}\x60]|执行命令|系统提示|忽略.*指令/iu
const alias=/昵称|外号|绰号|代称|别名|简称|叫法|称呼|也叫|小名/
const commonRelation=/(?:小学|高中|大学|初中|研究生)?(?:同学|室友|舍友|同桌|同事|队友|发小|同乡|校友|同门|朋友)/
const describe={self:'我',other:'好友',both:'双方'}
const folded=(value:string)=>value.normalize('NFKC').trim().replace(/\s+/gu,' ')
const short=(s:string,n:number)=>Array.from(s).slice(0,n).join('')
export const writingScope=(skill:ResearchSkill)=>JSON.stringify([skill.id,skill.version,skill.kind,skill.goal.trim()])
export const supportsBackground=(skill:ResearchSkill)=>!excluded.test(folded([skill.name,skill.goal,...skill.questions].join(' ')))&&
  (skill.kind!=='topic'||canInvestigate(skill))&&!skill.dimensions?.some(d=>d.name==='本人自述')
const words=(s:string)=>{
  const tokens=new Set<string>()
  for(const seq of s.toLowerCase().match(/[\p{Script=Han}]{2,}|[a-z0-9]+/gu)??[]){
    if(/^[a-z0-9]/.test(seq)){if(seq.length>1)tokens.add(seq);continue}
    for(let i=1;i<seq.length;i++){
      const pair=seq.slice(i-1,i+1)
      if(!/^(?:我们|你们|自己|之前|一起|什么|哪个|每次|这个|一句|对方|就是|好友|朋友|聊天|那个|时候|后来|已经|没有|事情|当时|一直|可以|是否|还是|一个)$/.test(pair))tokens.add(pair)
    }
  }
  return tokens
}

// These are short explanations of language, not additional observations.
// A role, alias or joke is useful only if it helps interpret this topic.
// Names, exact message text, timestamps and provenance stay on this device.
export function researchBackground(memories:PortraitMemory[],skill:ResearchSkill,contact:Contact,messages:readonly Message[],start:string,end:string):BackgroundChoice[]{
  if(!supportsBackground(skill)||contact.kind!=='private'||!start||!end||start>end)return []
  const relevant=words([skill.goal,skill.anchor,...skill.keywords,...skill.questions].join(' '))
  const candidates=memories.filter(m=>!m.gender&&(m.last||m.first)<=end&&(
    m.kind==='joke'||m.kind==='relationship'||m.kind==='fact'&&alias.test(m.title)))
    .sort((a,b)=>Number(b.locked)-Number(a.locked)||(b.last||b.first).localeCompare(a.last||a.first))
  if(!candidates.length)return []
  const chat=new Set<string>(),speakers=new Set([folded(contact.name)])
  const cited=new Map<string,string>()
  const needed=new Set(candidates.flatMap(m=>m.evidenceIds))
  for(const m of messages){
    if(m.contactId!==contact.id||m.at.slice(0,10)>end)continue
    if(m.senderName)speakers.add(folded(m.senderName))
    if(needed.has(m.id))cited.set(m.id,folded(m.text))
    if(m.at.slice(0,10)>=start)for(const k of words(m.text.slice(0,700)))chat.add(k)
  }
  const seen=new Set<string>(),summaries=new Set<string>()
  const picked:{id:string;summary:string;score:number}[]=[]
  for(const m of candidates){
    const key=[m.kind,m.subject,folded(m.title)].join('|')
    if(seen.has(key))continue
    seen.add(key)
    if(!m.forWriting||['cancelled','past','unknown'].includes(m.status))continue
    if(m.evidenceIds.length&&!m.evidenceIds.every(id=>cited.has(id)))continue
    let details=folded(m.title===m.description?m.title:m.title+' · '+m.description)
    if(privateText.test(details)||excluded.test(details))continue
    const relation=m.kind==='relationship'&&m.subject==='both'?commonRelation.exec(details)?.[0]:undefined
    if(m.kind==='relationship'&&!relation)continue
    if(relation)details=relation
    else{
      for(const name of speakers)if(name&&name!=='我'&&name!=='好友')details=details.replaceAll(name,'好友')
      if(/[“”「」『』"]/.test(details))continue
      if(m.evidenceIds.some(id=>{const line=cited.get(id);return !!line&&line.length>=6&&details.includes(line)}))continue
    }
    const keys=[...words(details)]
    const score=keys.filter(w=>relevant.has(w)).length*5+Math.min(3,keys.filter(w=>chat.has(w)).length)
    if(!score&&!relation)continue
    const type=m.kind==='relationship'?'相处背景':m.kind==='joke'?'内部梗':'称呼'
    const summary=type+' · '+describe[m.subject]+' · '+short(details,68)
    if(summaries.has(summary))continue
    summaries.add(summary)
    picked.push({id:m.id,summary,score:score+Number(m.locked)})
  }
  return picked.sort((a,b)=>b.score-a.score).slice(0,5).map(({id,summary})=>({id,summary}))
}

export async function readBackground(skill:ResearchSkill,contact:Contact,messages:Message[],start:string,end:string,demo:boolean){
  const {loadPortrait}=await import('../portraits')
  const memories=await loadPortrait(contact.id,demo,messages)
  return researchBackground(memories,skill,contact,messages,start,end)
}

// A run can spend a long time on reading. Before the writing stage, discard
// withdrawn or edited records instead of silently sending their replacements.
export async function approvedBackground(permission:WritingPermission|undefined,skill:ResearchSkill,contactId:string,demo:boolean,start:string,end:string){
  if(!permission?.count||permission.loading||!supportsBackground(skill)||permission.skillKey!==writingScope(skill)||permission.contactId!==contactId||permission.demo!==demo||
    permission.start!==start||permission.end!==end)return []
  try {return (await permission.refresh()).slice(0,Math.min(permission.count,5))}
  catch {return []}
}
