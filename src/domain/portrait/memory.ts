import type { Message } from '../types'
import { hasChatText } from '../editorialMessages'

export const kinds = ['fact','impression','relationship','event','plan','joke','interest'] as const
export const statuses = ['ongoing','happened','unknown','cancelled','joke','past'] as const
export type MemoryKind = typeof kinds[number]
export type MemoryStatus = typeof statuses[number]
export type PortraitMemory = {
  id:string; kind:MemoryKind; subject:'self'|'other'|'both'; title:string; description:string; status:MemoryStatus
  evidenceIds:string[]; first:string; last:string; source:'manual'|'model'|'local'
  locked:boolean; forWriting:boolean; forImage:boolean; gender?:'男'|'女'
}
export type PortraitBook = { records:PortraitMemory[]; hidden:string[] }
export const emptyBook=():PortraitBook=>({records:[],hidden:[]})
export function blankMemory():PortraitMemory {
  return {id:crypto.randomUUID(),kind:'fact',subject:'other',title:'',description:'',status:'ongoing',evidenceIds:[],
    first:'',last:'',source:'manual',locked:true,forWriting:true,forImage:true}
}
const clean = (s:string) => s.normalize('NFKC').toLowerCase().replace(/[\p{P}\p{S}\s]+/gu,'')
const date = (s:string) => !s || /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s)) && new Date(s).toISOString().slice(0,10)===s
export function validMemory(memory:PortraitMemory) {
  const m={...memory,title:memory.title.trim(),description:memory.description.trim()}
  if(!m.id || !m.title || !m.description || m.title.length>80 || m.description.length>600) throw Error('请填写标题和内容，标题最多 80 字，正文最多 600 字。')
  if(!date(m.first)||!date(m.last)||(m.first&&m.last&&m.first>m.last)) throw Error('请检查日期范围。')
  if(!kinds.includes(m.kind)||!statuses.includes(m.status)||!['self','other','both'].includes(m.subject)) throw Error('这条记录的类型或归属无效。')
  if(m.source==='manual') delete m.gender // gender is changed only through the explicit controls
  return m
}

// Content checksums are local change detectors, never authentication or public identifiers.
export function stamp(input:string) {
  let high=5381, low=2166136261
  for(let i=0;i<input.length;i++){
    const n=input.charCodeAt(i)
    high=Math.imul(high,33)^n
    low=Math.imul(low^n,16777619)
  }
  return (high>>>0).toString(36)+'.'+(low>>>0).toString(36)
}
export type Piece = {key:string; id:string; at:string; sender:Message['sender']; text:string}
export function splitRows(messages:Message[]) {
  const rows:Piece[]=[]
  for(const {id,at,sender,text} of messages) {
    if(!hasChatText({text})) continue
    // Split oversized messages on code-point boundaries, retaining the original link.
    for(let from=0;from<text.length;) {
      let to=Math.min(text.length,from+11500)
      if(to<text.length && /[\uD800-\uDBFF]/.test(text[to-1])) to--
      const part=text.slice(from,to)
      if(part.trim()) rows.push({key:stamp(JSON.stringify([id,at,sender,from,part])),id,at,sender,text:part})
      from=to
    }
  }
  return rows
}
export type Batch={targets:Piece[];rows:Piece[]}
export const portraitBatchLimits={targets:260,chars:16_000} as const
export function makeBatches(all:Piece[],done?:Set<string>) {
  const batches:Batch[]=[]
  let batch:Batch|undefined,volume=0
  for(let i=0;i<all.length;i++) {
    const row=all[i]
    if(done?.has(row.key)) {batch=undefined;continue}
    if(!batch || batch.targets.length>=portraitBatchLimits.targets || volume+row.text.length>portraitBatchLimits.chars) {
      const before=all.slice(Math.max(0,i-3),i).filter(p=>p.text.length<=600)
      batch={targets:[],rows:[...before]}
      batches.push(batch)
      volume=0
    }
    batch.rows.push(row);batch.targets.push(row);volume+=row.text.length
  }
  return batches
}

export const toPayload=(batch:Batch)=>batch.rows.map(({key,at,sender,text})=>({id:key,at,sender,text}))
// Dates, speaker attribution and message links are rebuilt locally, never accepted from the model.
export function normalizeBatch(batch:Batch, input:unknown):PortraitMemory[] {
  if(!Array.isArray(input)) throw Error('模型未返回可用的画像记录。')
  const byKey=new Map(batch.rows.map(row=>[row.key,row]))
  const targets=new Set(batch.targets.map(row=>row.key))
  const memories:PortraitMemory[]=[]
  for(const item of input) {
    if(!item || !Array.isArray(item.evidenceIds) || !item.evidenceIds.length ||
        !item.evidenceIds.every((k:unknown)=>typeof k==='string'&&byKey.has(k))) throw Error('画像依据与本批原话不一致，请重试。')
    if(!item.evidenceIds.some((k:string)=>targets.has(k))) continue
    const refs:Piece[]=item.evidenceIds.map((k:string)=>byKey.get(k)!)
    const days=refs.map(r=>r.at.slice(0,10)).sort()
    const m=validMemory({...blankMemory(),kind:item.kind,subject:item.subject,title:item.title,description:item.description,
      status:item.status,first:days[0],last:days.at(-1)!,source:'model',locked:false,
      forImage:!['impression'].includes(item.kind),evidenceIds:[...new Set(refs.map(r=>r.id))]})
    if(m.kind==='fact' && (item.gender==='男'||item.gender==='女') && refs.some(row=>row.sender===item.subject)) m.gender=item.gender
    memories.push(m)
  }
  return memories
}

const signature=(m:PortraitMemory)=>[m.subject,m.kind,clean(m.title),m.gender||'',m.status].join('|')
const identity=(m:PortraitMemory)=>stamp(signature(m)+'|'+(m.kind==='event'?m.first:clean(m.description)))
function blocked(book:PortraitBook,m:PortraitMemory) {
  return book.hidden.includes('id:'+m.id) || book.hidden.includes('memory:'+identity(m))
}
export function forgetMemory(book:PortraitBook,m:PortraitMemory):PortraitBook {
  const hidden=new Set(book.hidden)
  hidden.add('id:'+m.id)
  if(m.source!=='manual'||m.evidenceIds.length) hidden.add('memory:'+identity(m))
  return {records:book.records.filter(item=>item.id!==m.id),hidden:[...hidden]}
}
export function saveMemory(book:PortraitBook, value:PortraitMemory, original?:PortraitMemory):PortraitBook {
  const m=validMemory(value)
  const hidden=new Set(book.hidden)
  if(original && m.source==='manual' && original.source!=='manual') hidden.add('memory:'+identity(original))
  return {records:[m,...book.records.filter(item=>item.id!==m.id)],hidden:[...hidden]}
}
const pairs=(s:string)=>new Set(Array.from({length:Math.max(0,s.length-1)},(_,i)=>s.slice(i,i+2)))
function sameMemory(a:PortraitMemory,b:PortraitMemory) {
  if(a.subject!==b.subject || a.kind!==b.kind || a.gender!==b.gender) return false
  const shares=a.evidenceIds.some(id=>b.evidenceIds.includes(id))
  if(a.kind==='event'&&!shares&&a.first!==b.first) return false
  // Avoid merging real events and hypothetical versions of the same story.
  if(a.status!==b.status && !(a.locked&&shares)) return false
  const title=clean(a.title),other=clean(b.title)
  if(title===other && (shares || clean(a.description)===clean(b.description))) return true
  if(!shares && title!==other) return false
  const words=pairs(clean(a.description)), more=pairs(clean(b.description))
  const overlap=[...words].filter(t=>more.has(t)).length / Math.max(1,words.size+more.size)
  return overlap >= (shares ? .21 : .39) || (shares && title===other)
}
export function mergeAnalysis(book:PortraitBook, incoming:PortraitMemory[]) {
  const records=[...book.records]
  for(const m of incoming) {
    if(blocked(book,m)) continue
    const i=records.findIndex(prev=>sameMemory(prev,m))
    if(i<0) {records.push(m);continue}
    const prev=records[i]
    if(prev.locked) continue
    const mostRecent=prev.last>m.last?prev:m
    records[i]={...mostRecent,id:prev.id,locked:prev.locked,forWriting:prev.forWriting,forImage:prev.forImage,
      first:[prev.first,m.first].filter(Boolean).sort()[0]||'',last:mostRecent.last,
      evidenceIds:[...new Set([...prev.evidenceIds,...m.evidenceIds])]}
  }
  return {...book,records}
}

export function localMemories(messages:Message[],demo:boolean):PortraitMemory[] {
  const list:PortraitMemory[]=[],seen=new Map<string,PortraitMemory>()
  function add(refs:Message[],kind:MemoryKind,subject:PortraitMemory['subject'],title:string,description:string,status:MemoryStatus) {
    if(!refs.length) return
    const id='local-'+stamp(JSON.stringify([subject,kind,title,description]))
    const saved=seen.get(id)
    if(saved) {
      saved.last=refs.at(-1)!.at.slice(0,10)
      saved.evidenceIds.push(...refs.map(r=>r.id))
      return
    }
    const row:PortraitMemory={id,subject,kind,title,description,source:'local',status,first:refs[0].at.slice(0,10),last:refs.at(-1)!.at.slice(0,10),
      locked:false,forWriting:true,forImage:kind!=='impression',evidenceIds:refs.map(r=>r.id)}
    list.push(row);seen.set(id,row)
  }
  const first=messages.find(hasChatText)
  if(first) {
    add([first],'event','both','记录里的第一句话','这是这份聊天记录能追溯到的开头，相识的日子可能更早。','happened')
    list[0].forImage=list[0].forWriting=false
  }
  for(const msg of messages) {
    const line=msg.text.trim()
    if(line.length>120 || !/^(?:我|咱|上次)/.test(line) || /[?？“”「」"：:【\n]|假如|如果|开玩笑|扮演|假装|要是|才怪|哈哈|角色|其实不是/.test(line)) continue
    const who=msg.sender
    const occupation=/^我(?:现在|目前|今年)?(?:是(?:一?个|一名)?|在读|读|上)(大学生|大[一二三四]|研[一二三]|研究生|高中生|学生|老师|教师|程序员|设计师|工程师|医生|护士|厨师|实习生|计算机专业)(?=$|[啊呀嘛呢了，,。！!\s])/.exec(line)
    const hair=/^我(?:现在|刚刚?|一直)?(?:是|留着?|剪了?|剪成了?|染了?|换成了?)(?:一头|个)?(短发|长发|齐肩发|寸头|卷发|马尾|黑发|棕发)(?=$|[啊呀嘛呢了，,。！!\s])/.exec(line)
    if(occupation) add([msg],'fact',who,'身份与学业',occupation[1],'ongoing')
    if(hair) add([msg],'fact',who,'当时的发型',hair[1],'ongoing')
    if(/^我(?:平时|一直|每天|现在都)(?:都)?戴(?:着)?眼镜/.test(line)) add([msg],'fact',who,'眼镜','戴眼镜','ongoing')
    if(/^我(?:现在|平时|一直)?不戴眼镜/.test(line)) add([msg],'fact',who,'眼镜','不戴眼镜','ongoing')
    const relationship=/^(?:我们|咱俩|我俩)(?:以前|曾经)?是(?:大学|高中|初中|小学)?(?:同桌|舍友|室友|同学|同事|队友|发小)(?=$|[，,。！!\s])/.exec(line)
    if(relationship) add([msg],'relationship','both','我们怎么认识的',relationship[0],/以前|曾经/.test(line)?'past':'ongoing')
    const hobby=/^我(?:最近|一直|平时)?(?:很|特别|最)?喜欢(打篮球|看小说|打游戏|打羽毛球|跑步|露营|踢足球|摄影|画画|看电影|看书|游泳|做饭|爬山)(?=$|[，,。！!\s])/.exec(line)
    if(hobby) add([msg],'interest',who,hobby[1],'曾明确说过喜欢'+hobby[1]+'。','ongoing')
  }
  if(demo && first?.contactId==='ayuan') {
    const example=(dates:string[],kind:MemoryKind,title:string,body:string,status:MemoryStatus,subject:PortraitMemory['subject']='both')=>
      add(messages.filter(m=>dates.some(key=>m.at.startsWith(key))&&m.id.startsWith('ayuan-')),kind,subject,title,body,status)
    example(['2025-03-12T21','2025-04-28T19'],'plan','一直没订下来的青岛之行','阿远先收藏了能看海的青旅。等到四月底，车票还在候补。','unknown')
    example(['2026-03-16T22','2026-04-09T20'],'joke','攻略叫「青岛_最终版」','隔了一年，攻略还是那一份。所谓的最终版，又把出发日期改成了暑假。','joke')
    example(['2026-05-08T17','2026-05-09T19'],'event','北门的那顿拉面','前一天阿远说他请客，第二天我发去了谢谢。','happened')
    example(['2026-07-21T01'],'event','凌晨一点，报名表填到一半','那天聊到要不要考研。谁也没有想好，睡前只约定谁先醒就打电话。','happened')
    example(['2026-09-12T18','2026-11-20T20'],'relationship','先去吃一家近的','青岛还在攻略里，校门口那家「青岛海鲜」倒成了常去的店。','happened')
    example(['2026-03-17T23','2026-11-21T23'],'impression','说完晚安，还想多聊一会儿','两次互道晚安后，我们又聊起了青岛。一句「等一下」，就把那趟旅行重新捡起来。','unknown')
  }
  return list
}

export function materialize(book:PortraitBook,local:PortraitMemory[]) {
  const rows=[...book.records]
  const ids=new Set(rows.map(r=>r.id))
  for(const m of local) if(!ids.has(m.id)&&!blocked(book,m)&&!rows.some(row=>sameMemory(row,m))) rows.push(m)
  return rows.sort((a,b)=>b.last.localeCompare(a.last)||b.first.localeCompare(a.first))
}
