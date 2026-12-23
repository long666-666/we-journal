import type { ResearchSkill, ResearchReference, ResearchDimension, SkillKind, ChartType, ResearchIntent, WritingStyle } from './types'
import {analysisNames} from './types'

export const intentNames:Record<ResearchIntent,string>={
  study:'主题研究',behavior:'行为类比',reference:'称呼与玩梗',
}
export const writingStyles:Record<WritingStyle,string>={
  parody:'一本正经地开玩笑',roast:'损友文学',warm:'温柔纪实',academic:'学术论文',essay:'深夜随笔',meme:'互联网抽象文学',
}

export const builtinSkills: ResearchSkill[] = [
  {
    id: 'goodnight', version: 1, builtin: true, name: '晚安之后', kind: 'goodnight',
    goal: '说了晚安以后，我们又聊了多久？',
    keywords: ['晚安','晚安安','早点睡','先睡了','睡啦','好梦'], exclusions: [],
    questions: ['有多少个晚上互道晚安？', '谁先说晚安，又是谁重开话题？', '哪一晚的告别拖得最久？'],
    instructions: '按中午到次日中午划分夜晚，识别真实的告别。排除歌词、转述和反问，合并重复告别。区分礼貌回晚安与重新开启对话。静默达到设定间隔后停止追踪。',
    gapMinutes: 30, chart: 'dots',
  },
  {
    id: 'affinity', version: 1, builtin: true, name: '双向好感度', kind: 'affinity',
    goal: '谁常主动靠近，谁更习惯回应？',
    keywords: [], exclusions: [],
    questions: ['谁更常自发开启交流？','谁记得对方说过的小事？','遇到困难时，彼此怎样回应？','哪些投入是双方都有的？'],
    instructions: '分别观察我和对方的自愿交往、个人重视、投入维系和理解回应。每条只归入证据最强的一项。区分例行任务、转述与自发关心。不将频率解释为恋爱概率，也不修改本人手记的好感度。',
    gapMinutes: 240, chart: 'paired',
  },
  {
    id: 'dinner', version: 1, builtin: true, name: '请客兑现研究', kind: 'dinner',
    goal: '那些说好的“下次我请”，后来呢？',
    keywords: ['我请','请你吃','我买单','算我的','这顿我来','下次请','我来付','我付','你请','请客','谢谢老板','破费','请我吃','谢啦','已付','买过单','我结账'], exclusions: [],
    questions: ['谁更常提出请客？','有多少承诺在聊天中找到了兑现线索？','哪几顿饭还没有下文？'],
    instructions: '区分主动承诺和已经发生的付款或致谢。排除否定、玩笑和第三方转述。同一顿饭的反复提醒合并。仅将明确的后续证据匹配给付款人相符的承诺，缺少证据只标记为未确认。',
    gapMinutes: 120, chart: 'line',
  },
]

export const kinds: Record<SkillKind, string> = {
  goodnight: '告别与续聊', affinity: '双向互动', dinner: '承诺与兑现', topic: '自定义主题',
}
export const charts: Record<ChartType, string> = {
  bar: '柱状图', line: '折线图', dots: '点阵图', paired: '双向对比',
}

type Design = { dimensions: ResearchDimension[]; literature: string }
const design = (literature:string, rules:Record<string,string>):Design => ({
  literature, dimensions:Object.entries(rules).map(([name,rule])=>({name,rule})),
})
// Earlier Skills contain prose and keywords but no machine-readable observation
// categories. Resolve their defaults at runtime without changing saved studies.
const designs = {
  goodnight: design('conversation closing sequences instant messaging', {
    晚安:'当事人向对方告别准备休息，包含对告别的回应。排除转述、讨论和引用。',
  }),
  affinity: design('interpersonal intimacy self disclosure perceived partner responsiveness', {
    自愿交往:'主动开启非事务交流、分享或邀约。',个人重视:'具体记起对方的近况和曾经说过的事。',
    投入维系:'为对方花费时间、精力，主动帮忙或兑现约定。',理解回应:'接住前文的情绪、追问或给予支持。',
  }),
  dinner: design('communal relationships keeping track of needs exchange relationships', {
    承诺:'发言者明确提出由自己承担这一餐的花费。',兑现:'实际买单的自述，或另一方对已经请客的致谢。',
  }),
  preference: design('conversational aspect based sentiment analysis opinion extraction', {
    明确喜欢:'本人明确表达喜爱、偏爱。保留比较对象和使用情境。',
    明确不喜欢:'本人明确表达排斥或不喜欢，注意否定与反话。',
    习惯与重复选择:'本人明说经常这样选，或该段对话明确呈现反复主动选择。不能仅凭重复提及推断喜欢。',
    当次选择:'某次购买、点单、邀约中表达具体选择。临时选择不能当作稳定偏好。',
    想尝试:'本人表达想试、想去、想体验，未必喜欢或已体验。',
    偏好变化:'本人明确对比过去和现在的看法，记录何时、对什么、如何变化。不同情境的选择单独保留。',
  }),
  behavior: design('humor behavior interpersonal communication', {
    典型举动:'本人做了或说了什么，与比喻对象的哪项特征相像。单独提到角色、发周边商品或叫外号不算。',
    出人意料的回应:'结合上下文，记录当事人怎样接话、行动或反转了预期。保留对照和不符合的实例。',
    重复出现的习惯:'本人明确提及反复做同一件事的场合，不能从一句口头禅推断稳定的性格。',
  }),
  joke: design('lexical entrainment referring expressions dialogue conversational alignment', {
    自称:'发言者用目标角色或别称指代自己。',称呼对方:'用该称谓指向对话另一人，有明确上下文。',
    接梗:'对方沿用了前文玩笑或做出明确呼应，即使没重复原词也保留两条证据。',
    纠正或否认:'对方明确否认、纠正这个称呼。',讨论角色:'把角色当作话题或表情包讨论，并未指代对话中的人。',
  }),
  generic: design('topic segmentation in dialogue conversations', {
    明确提及:'有具体对象、场景或行动的直接表达，切合研究问题。',回应与补充:'对前文主题作出实质回应，关联原提议。',
    进展或变化:'围绕同一件事有了新进展、改变或明确结果。没有提及结果时保留未知。',
  }),
}
export function researchFamily(skill: ResearchSkill) {
  if (skill.kind!=='topic') return skill.kind
  if (skill.intent==='behavior') return 'behavior'
  if (skill.intent==='reference') return 'joke'
  const topic = skill.name+' '+skill.goal
  if (/偏好|喜好|兴趣爱好|喜欢什么|爱吃什么|口味/.test(topic)) return 'preference'
  if (!skill.intent && /接梗|玩梗|别称|称呼|外号|绰号|昵称/.test(topic)) return 'joke'
  return 'generic'
}
export function effectiveSkill(skill:ResearchSkill) {
  const family=researchFamily(skill)
  const defaults = designs[family]
  const custom = skill.kind==='topic'
  const intent:ResearchIntent=custom && skill.intent ? skill.intent : family==='joke'?'reference':'study'
  const style:WritingStyle=skill.style??(intent==='behavior'?'parody':'warm')
  return {...skill,
    intent,style,
    dimensions:custom && skill.dimensions?.length ? skill.dimensions : defaults.dimensions,
    focus:custom && skill.focus ? skill.focus : intent==='behavior'?'other' as const:'both' as const,
    grouping:custom && skill.grouping ? skill.grouping : 'episode' as const,
    literature:skill.literature?.trim() || defaults.literature,
  }
}

// The reference list is curated, not authored by the model. Background articles
// explain a research lens only. The report's thresholds are local conventions.
export function bibliography(kind: SkillKind): ResearchReference[] {
  switch (kind) {
    case 'goodnight': return [
      { title: 'Schegloff, E. A. & Sacks, H. (1973). Opening up closings. Semiotica, 8(4), 289–327.', url: 'https://doi.org/10.1515/semi.1973.8.4.289' },
      { title: 'Raclaw, J. Two patterns for conversational closings in instant message discourse. Colorado Research in Linguistics.', url: 'https://journals.colorado.edu/index.php/cril/article/download/293/437' },
    ]
    case 'affinity': return [
      { title: 'Laurenceau, J. P., Barrett, L. F. & Pietromonaco, P. R. (1998). Intimacy as an interpersonal process. JPSP, 74(5), 1238–1251.', url: 'https://doi.org/10.1037/0022-3514.74.5.1238' },
      { title: 'Collins, N. L. & Miller, L. C. (1994). Self-disclosure and liking: A meta-analytic review. Psychological Bulletin, 116(3), 457–475.', url: 'https://pubmed.ncbi.nlm.nih.gov/7809308/' },
    ]
    case 'dinner': return [
      { title: 'Clark, M. S. et al. (1986). Keeping track of needs in communal and exchange relationships. Journal of Personality and Social Psychology.', url: 'https://pubmed.ncbi.nlm.nih.gov/3746615/' },
    ]
    default: return []
  }
}

export function blankSkill(goal = ''): ResearchSkill {
  return { id: crypto.randomUUID(), version: 1, name: '', kind: 'topic', goal,
    keywords: [], exclusions: [], questions: goal ? [goal.slice(0,120)] : [],
    instructions: '只统计当事人明确表达的行为。排除转述、玩笑、假设和否定，不能确认的单独标记。',
    gapMinutes: 30, chart: 'bar' }
}
export function splitList(value: string) {
  return [...new Set(value.split(/[,，、;\n；]/u).map(word => word.trim()).filter(Boolean))]
}

function validString(value: unknown, length: number): value is string {
  return typeof value === 'string' && !!value.trim() && value.length <= length &&
    !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]|<\/?[a-z!][^>]*>|javascript\s*:|data\s*:\s*text\/html/iu.test(value)
}
function checkList(value: unknown, maxItems: number, maxLength: number): value is string[] {
  return Array.isArray(value) && value.length <= maxItems && value.every(item => validString(item, maxLength))
}

export function checkSkill(value: unknown): ResearchSkill {
  const v = value as Partial<ResearchSkill>
  if (!v || typeof v !== 'object' || typeof v.kind !== 'string' || !Object.hasOwn(kinds,v.kind) || typeof v.chart !== 'string' || !Object.hasOwn(charts,v.chart))
    throw Error('请选择支持的分析方法与图表。')
  if (!validString(v.name,40) || !validString(v.goal,600) || !validString(v.instructions,600))
    throw Error('请补全研究名称、目标和判断标准。名称限 40 字，目标及规则各限 600 字。')
  if (!checkList(v.keywords,32,40) || !checkList(v.exclusions,20,40))
    throw Error('最多 32 个检索词、20 个排除词，每个不超过 40 字。深度分析可不填检索词。')
  if(v.analyses!==undefined && (!Array.isArray(v.analyses)||v.analyses.length>12||
    !v.analyses.every(k=>typeof k==='string'&&Object.hasOwn(analysisNames,k))))throw Error('请选择支持的统计图表。')
  if (v.dimensions!==undefined && (!Array.isArray(v.dimensions) || !v.dimensions.length || v.dimensions.length>8 ||
      v.dimensions.some(d=>!d || !validString(d.name,20) || !validString(d.rule,200)) ||
      new Set(v.dimensions.map(d=>d.name.trim())).size!==v.dimensions.length))
    throw Error('请设置 1–8 个不重名的观察维度，每项名称限 20 字、规则限 200 字。')
  if (v.focus!==undefined && !['both','self','other'].includes(v.focus) ||
      v.grouping!==undefined && !['episode','message','day'].includes(v.grouping))
    throw Error('请选择有效的研究对象与统计单位。')
  if (v.literature!==undefined && (typeof v.literature!=='string' || (v.literature.trim() &&
      !/^[a-z][a-z -]{2,119}$/i.test(v.literature.trim()))))
    throw Error('文献检索请用简短的英文学术词组，最多 120 字符，不含姓名或聊天原文。')
  if (!checkList(v.questions,6,120) || !v.questions.length) throw Error('请列出 1–6 个问题，每行一条，每条不超过 120 字。')
  if (!v.gapMinutes || !Number.isInteger(v.gapMinutes) || v.gapMinutes < 1 || v.gapMinutes > 1440)
    throw Error('静默间隔需填 1–1440 之间的整数。')
  if ((v.intent!==undefined && (typeof v.intent!=='string'||!Object.hasOwn(intentNames,v.intent)|| (v.kind!=='topic'&&v.intent!=='study'))) ||
      (v.style!==undefined && (typeof v.style!=='string'||!Object.hasOwn(writingStyles,v.style)))) throw Error('请选择有效的研究意图和文风。')
  for(const [field,limit] of [['anchor',40],['background',400],['narrative',300]] as const){
    const text=v[field]
    if(text!==undefined && (typeof text!=='string'||(text.trim()&&!validString(text,limit)))) throw Error('角色、背景或叙事要求格式错误或超出长度。')
  }
  if(v.intent==='behavior'&&!v.anchor?.trim()) throw Error('请填写要拿来作比喻的角色或形象。')
  if(v.anchor && /wxid_|https?:|@|\b1[3-9]\d{9}\b/iu.test(v.anchor)) throw Error('请用公开角色或梗，不要填写账号或联系方式。')
  const purpose = [v.name,v.goal,...v.questions,v.instructions,v.anchor,v.background,v.narrative,...(v.dimensions??[]).flatMap(d=>[d.name,d.rule])].join(' ')
  if (/(?:性取向|性倾向|同性恋|男同(?!学|事|伴|胞|桌)|女同(?!学|事|伴|胞|桌)|是否是?gay|是不是gay|性别认同|种族|宗教信仰|政治立场|精神疾病)/iu.test(purpose)
    && (!/本人.*自述|明确自述|自己明确说过/.test(purpose) || /猜测|推断|概率|鉴定|可能性|几率|是不是|判断|推测/.test(purpose)))
    throw Error('可研究双方的互动方式或仅整理本人明确自述，不能由聊天习惯推断敏感身份。')
  return {
    id: typeof v.id === 'string' && /^[a-z0-9-]{1,64}$/i.test(v.id) ? v.id : crypto.randomUUID(),
    version: Number.isSafeInteger(v.version) && Number(v.version)>0 ? v.version! : 1,
    name: v.name.trim(), goal: v.goal.trim(), instructions: v.instructions.trim(),
    chart: v.chart, kind: v.kind, gapMinutes: v.gapMinutes,
    ...(v.analyses?.length?{analyses:[...new Set(v.analyses)]}:{}),
    ...(v.dimensions?{dimensions:v.dimensions.map(d=>({name:d.name.trim(),rule:d.rule.trim()}))}:{}),
    ...(v.focus?{focus:v.focus}:{}), ...(v.grouping?{grouping:v.grouping}:{}),
    ...(v.literature?.trim()?{literature:v.literature.trim()}:{}),
    ...(v.intent?{intent:v.intent}:{}),...(v.style?{style:v.style}:{}),
    ...(v.anchor?.trim()?{anchor:v.anchor.trim()}:{}),
    ...(v.background?.trim()?{background:v.background.trim()}:{}),
    ...(v.narrative?.trim()?{narrative:v.narrative.trim()}:{}),
    keywords: [...new Set(v.keywords.map(k => k.trim()))], exclusions: [...new Set(v.exclusions.map(k => k.trim()))],
    questions: v.questions.map(k => k.trim()),
  }
}

export function serializeSkill(skill: ResearchSkill) {
  return JSON.stringify({ format: 'wejourney.skill', schema: 1, skill: checkSkill(skill) }, null, 2)
}
export function importSkill(content: string): ResearchSkill {
  let bundle
  try { bundle = JSON.parse(content.replace(/^\uFEFF/, '')) }
  catch { throw Error('无法解析文件，请导入 wejourney 导出的 Skill JSON。') }
  if (bundle?.format !== 'wejourney.skill' || bundle?.schema !== 1)
    throw Error('文件格式或版本不受支持。请导入 wejourney 的 Skill 分析包。')
  return { ...checkSkill(bundle.skill), id: crypto.randomUUID(), version: 1 }
}
