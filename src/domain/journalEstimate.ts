import type { Message } from './types'
import type { ContactEvent } from './contactEvents'
import type { JournalSelection } from './journalJobs'
import type { JournalSection } from '../features/journal/draft'
import { combineEstimates, estimateTextTokens, estimateWork } from './workEstimate'

// Match the server's 24k background / 9k interactive selection windows,
// 600-character overlap allowance, 3 workers and 5 chapters per writing batch.
export function estimateSelection(messages:readonly Message[], interactive=false) {
  const budget=(interactive?9000:24000)-600
  let occupied=2, windows=0, tokens=0
  let previous:{size:number;tokens:number}[]=[]
  for(const [index,m] of messages.entries()) {
    const parts=m.text.match(/[\s\S]{1,3200}/gu)??[]
    for(const text of parts) {
      const row=JSON.stringify({source:index+1,at:m.at,sender:m.sender,text})
      if(occupied>2 && occupied+row.length+1>budget) {
        tokens+=previous.reduce((sum,p)=>sum+(p.size<=115?p.tokens:0),0)
        previous=[]
        occupied=2
      }
      if(occupied===2)windows++
      const cost=estimateTextTokens(row)+1
      previous.push({size:row.length,tokens:cost})
      if(previous.length>5)previous.shift()
      occupied+=row.length+1
      tokens+=cost
    }
  }
  const selection=estimateWork({kind:'journal',requests:windows,parallel:3,inputChars:0,inputTokens:tokens,
    extraInputPerRequest:1200,outputPerRequest:Math.min(950,Math.ceil(120+tokens/Math.max(1,windows)*.12))})
  if(windows<2)return selection
  const merge=estimateWork({kind:'journal',requests:Math.ceil(windows/5),parallel:3,inputChars:0,
    inputTokens:windows*1450,extraInputPerRequest:620,outputPerRequest:1100})
  return combineEstimates(selection,merge)
}

export function estimateIllustrations(count:number,parallel:number,sections?:readonly JournalSection[],edit=false) {
  const tokens=sections?sections.reduce((sum,s)=>sum+estimateTextTokens(
    [s.title,s.accentText,...s.entries.slice(0,6).map(e=>e.text.slice(0,900))].join('\n')),0):count*230
  return estimateWork({kind:'visual',requests:edit?0:count,images:count,parallel,
    inputChars:0,inputTokens:edit?0:tokens,extraInputPerRequest:940,outputPerRequest:340})
}

function writing(count:number,tokens:number) {
  const requests=Math.ceil(count/5)
  return estimateWork({kind:'journal',requests,parallel:3,inputChars:0,inputTokens:tokens,
    extraInputPerRequest:1300,outputPerRequest:requests?Math.ceil(90+count*390/requests):0})
}

export function estimateChosenStories(selection:readonly JournalSelection[],candidates:readonly ContactEvent[],
  byId:ReadonlyMap<string,Message>,parallel:number) {
  const selected=new Set(selection.map(s=>s.eventId))
  let tokens=0
  for(const item of candidates) {
    if(!selected.has(item.id))continue
    tokens+=estimateTextTokens(item.title+item.summary)+115
    // The writer sees short citations plus a small amount of adjacent context.
    for(const id of item.sourceIds)tokens+=estimateTextTokens(byId.get(id)?.text.slice(0,260)??'')+135
  }
  const images=selection.filter(s=>s.mode==='image').length
  return combineEstimates(writing(selection.length,tokens),estimateIllustrations(images,parallel))
}

export function estimateJournal(messages:readonly Message[], review:boolean, reuse:boolean,
  maxEvents:number, withVisuals:boolean, parallel:number) {
  if(!messages.length || (review && reuse))return combineEstimates()
  const selection=estimateSelection(messages)
  if(review)return selection
  const count=Math.min(maxEvents,Math.max(1,Math.ceil(messages.length/50)),selection.requests*6)
  return combineEstimates(selection,writing(count,count*820),withVisuals?estimateIllustrations(count,parallel):undefined)
}
