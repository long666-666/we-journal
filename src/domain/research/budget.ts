export type ResearchBudget = {
  rounds:number; chapters:number; concurrency:number; maxCalls:number; maxTokens:number
  edit:boolean; literature:boolean; sectionWriting:boolean; scopeReview:boolean
}
export const defaultBudget:ResearchBudget={rounds:2,chapters:4,concurrency:3,maxCalls:100,maxTokens:1_000_000,edit:true,literature:true,sectionWriting:true,scopeReview:true}
export const budgetRanges:Record<'rounds'|'chapters'|'concurrency'|'maxCalls'|'maxTokens',[number,number]>={
  rounds:[0,4],chapters:[1,8],concurrency:[1,6],maxCalls:[1,3000],maxTokens:[1000,50_000_000],
}
const key='wejourney.research.budget.v1'
function normalize(input:Partial<ResearchBudget>|null):ResearchBudget {
  const budget={...defaultBudget}
  if(!input||typeof input!=='object')return budget
  for(const k of Object.keys(budgetRanges) as (keyof typeof budgetRanges)[]) {
    const n=input[k], [min,max]=budgetRanges[k]
    if(typeof n==='number'&&Number.isFinite(n))budget[k]=Math.max(min,Math.min(max,Math.floor(n)))
  }
  for(const k of ['edit','literature','sectionWriting','scopeReview'] as const)if(typeof input[k]==='boolean')budget[k]=input[k]!
  return budget
}
export function readBudget(){
  try{return normalize(JSON.parse(localStorage.getItem(key)??'{}'))}catch{return {...defaultBudget}}
}
export function saveBudget(value:ResearchBudget) {
  const next=normalize(value)
  localStorage.setItem(key,JSON.stringify(next))
  return next
}

// This is a local estimate of request inputs, not the provider's billing count.
// Reserve synchronously so simultaneous workers cannot overspend the same slot.
export function inputEstimate(body:unknown) {
  const text=JSON.stringify(body)
  const ascii=text.match(/[\x00-\x7f]/g)?.length??0
  return 2200+Math.ceil(ascii/3+(text.length-ascii)*1.35)
}
export class StudyMeter {
  calls=0
  tokens=0
  constructor(readonly budget:ResearchBudget=readBudget()) {}
  capacity(body:unknown) {
    return Math.max(0,Math.min(this.budget.maxCalls-this.calls,Math.floor((this.budget.maxTokens-this.tokens)/inputEstimate(body))))
  }
  reserve(body:unknown,requested=1) {
    const cost=inputEstimate(body)
    const limit=Math.min(requested,this.capacity(body))
    if(!limit)throw Object.assign(Error('已达到本次研究的请求或输入预算。可在设置中调高预算后重试，已完成的阅读批次将复用。'),{status:409})
    this.calls+=limit
    this.tokens+=limit*cost
    let settled=false
    return {limit,settle:(used:number)=>{
      if(settled || !Number.isInteger(used)||used<1||used>limit)return
      settled=true
      this.calls-=limit-used
      this.tokens-=(limit-used)*cost
    }}
  }
}
