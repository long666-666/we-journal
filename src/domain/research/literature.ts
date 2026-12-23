import type {ResearchReference, ResearchSkill, ResearchMode} from './types'
import {bibliography, researchFamily, effectiveSkill} from './skills'

export function catalog(skill:ResearchSkill):ResearchReference[] {
  const family=researchFamily(skill)
  const ref=(title:string,url:string,note:string):ResearchReference=>({title,url,note,source:'catalog'})
  if(family==='behavior') return [
    ref('Tversky, A. (1977). Features of similarity. Psychological Review, 84(4), 327–352.',
      'https://cogsci.ucsd.edu/~coulson/203/tversky-features.pdf','借鉴同时比较相似点和差异的思路。这里的角色类比是朋友间的玩笑，不是心理测验。'),
    ref('Braun, V. & Clarke, V. (2006). Using thematic analysis in psychology. Qualitative Research in Psychology, 3(2), 77–101.',
      'https://doi.org/10.1191/1478088706qp063oa','借鉴从具体材料中归纳和复核主题的思路。角色特征由本次方案提出，论文不为个人结论背书。'),
  ]
  if(family==='preference') return [
    ref('Li, B. et al. (2023). DiaASQ: A Benchmark of Conversational Aspect-based Sentiment Quadruple Analysis. Findings of ACL.',
      'https://aclanthology.org/2023.findings-acl.849/','借鉴对话中关联评价对象、方面、观点和情感的思路，结合上下文定位具体对象。'),
    ref('Pontiki, M. et al. (2014). SemEval-2014 Task 4: Aspect Based Sentiment Analysis. SemEval.',
      'https://aclanthology.org/S14-2004/','借鉴区分评价对象与评价方向的做法。暂时选择与长期喜好分开统计是本报告的约定。'),
  ]
  if(family==='joke') return [
    ref('Weise, A. et al. (2021). “Talk to me with left, right, and angles”: Lexical entrainment in spoken Hebrew dialogue. EACL.',
      'https://aclanthology.org/2021.eacl-main.23/','借鉴观察双方是否沿用相同指代表达的方法。研究语料不同，无法据此认定某个称呼就是共同玩笑。'),
  ]
  if(family==='generic') {
    const sources=[ref('Soni, M. et al. (2022). An Empirical Study of Topic Transition in Dialogue. CODI, 92–99.',
      'https://aclanthology.org/2022.codi-1.12/','借鉴对话题转换的观察，把消息前后的话放在一起读。会话的静默间隔由本项目设定。')]
    if(/王者荣耀|英雄联盟|排位赛|峡谷上分|\bMOBA\b/iu.test(skill.goal+' '+skill.name))
      sources.unshift(ref('Mora-Cantallops, M. & Sicilia, M.-Á. (2018). Exploring player experience in ranked League of Legends. Behaviour & Information Technology, 37(12), 1224–1236.',
        'https://doi.org/10.1080/0144929X.2018.1492631','参考该文摘要对段位和熟人组队的区分，分别核对个人排位经历与共同游戏的证据。研究对象是《英雄联盟》，不能据此判断本次聊天双方的水平或感受。'))
    return sources
  }
  const notes={
    goodnight:['区分告别表达和整轮交谈的实际结束。','补充即时消息中对话收尾方式的背景。'],
    affinity:['借鉴自我表达和对方回应两个观察角度。互动指数与权重由本项目定义。','用于理解主动表达与关系互动，不能据此推断个人的恋爱意愿。'],
    dinner:['参考双方如何留意彼此需求的讨论。饭局承诺和付款的配对规则由本项目定义。'],
  }
  return bibliography(skill.kind).map((r,i)=>({...r,source:'catalog',note:notes[family][i]}))
}

const fingerprint=(s:string)=>s.normalize('NFKC').toLowerCase().replace(/[^a-z0-9]/g,'')
function sameReference(a:ResearchReference,b:ResearchReference) {
  const title=(s:string)=>fingerprint(s.replace(/^.*?\(\d{4}\)\.\s*/u,''))
  const first=title(a.title),second=title(b.title)
  return (!!a.url && a.url.toLowerCase()===b.url?.toLowerCase()) ||
    (Math.min(first.length,second.length)>=20 && (first.startsWith(second)||second.startsWith(first)))
}

// Body citations use positions. Supplement the list without moving, replacing
// or removing any item the existing text could already refer to.
export function supplementReferences(existing:ResearchReference[],fresh:ResearchReference[]) {
  const archive=(r:ResearchReference)=>r.source==='archive'||/^数据来源[ ·]/.test(r.title)
  const sources=existing.filter(r=>!archive(r))
  const before=sources.length
  for(const item of fresh) {
    if(!archive(item) && !sources.some(r=>sameReference(r,item)) &&
       (item.source!=='crossref'||sources.filter(r=>r.source==='crossref').length<3)) sources.push(item)
  }
  return {references:[...sources,...existing.filter(archive)],added:sources.length-before}
}
export async function collectLiterature(skill:ResearchSkill,mode:ResearchMode,signal:AbortSignal) {
  const references=catalog(skill)
  const fallback='内置方法参考，未联网检索。文献用于说明方法，具体分析依据本次选区。'
  if(mode!=='paper') return {references,note:mode==='local'?'本机规则统计。所列文献供背景阅读，未进行语义复核。':fallback}
  try {
    // Never send the goal, personal identifiers, keywords or examples to a literature service.
    const response=await fetch('/api/research/literature',{method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({query:effectiveSkill(skill).literature}),signal:AbortSignal.any([signal,AbortSignal.timeout(22000)])})
    if(!response.ok) {
      const reason=response.status===400?'检索词不符合公共学术词表，请在方案中改用通用英文研究词组。':
        response.status===504?'Crossref 检索超时。':'Crossref 当前无法提供题录。'
      return {references,note:reason+'已保留内置方法来源，可在报告中单独补查文献。'}
    }
    const extra=(await response.json()).references as ResearchReference[]
    if(!Array.isArray(extra)) throw Error()
    let added=0
    for(const ref of extra) {
      if(!ref?.title || ref.source!=='crossref' || !ref.url?.startsWith('https://doi.org/10.')) continue
      if(added===3 || references.some(existing=>sameReference(existing,ref))) continue
      references.push(ref);added++
    }
    return {references,note:added?'Crossref 补充了 '+added+' 条相关书目。检索结果供延伸阅读，未将书目信息当作研究结论。':
      'Crossref 未返回新的匹配书目，保留已核对的内置方法来源。'}
  } catch {
    signal.throwIfAborted()
    return {references,note:'本次在线文献检索未成功，仅列出已核对的内置方法来源。'}
  }
}
