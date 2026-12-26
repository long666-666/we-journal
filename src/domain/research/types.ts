export type SkillKind = 'goodnight' | 'affinity' | 'dinner' | 'topic'
export type ResearchMode = 'local' | 'deep' | 'paper'
export type ResearchIntent = 'behavior'|'reference'|'study'
export type WritingStyle = 'parody'|'roast'|'warm'|'academic'|'essay'|'meme'
export type ResearchDimension = { name: string; rule: string }
export type ChartType = 'bar' | 'line' | 'dots' | 'paired'
export const analysisNames={
  months:'自然月趋势',shared:'共同提及日',mix:'双方话题占比',hours:'一天中的分布',activity:'同日提及次数',
  calendar:'活跃日历',shift:'前后阶段对比',sequence:'话题转换',responses:'接话用时',spread:'接话间隔分布',
  comparison:'话题排行',moments:'故事时间轴',
} as const
export type AnalysisKey=keyof typeof analysisNames
export type StudyGraphic={
  kind:'area'|'balance'|'waffle'|'histogram'|'scatter'|'curve'|'calendar'|'slope'|'box'|'flow'|'rank'|'timeline'
  title:string;labels:string[];series:{name:string;values:number[]}[];unit:string;caption:string;insight:string
  key:string;points?:[number,number][];note?:string;measures?:ResearchMetric[]
}
export type StudyMoment={chapter:number; turns:{sender:'self'|'other';seconds:number}[];guess?:boolean;crossedMidnight?:boolean}
export type FindingRow={subject:string;finding:string;dates:string[];sourceIds?:string[]}
export type FindingTable={chapter:number;rows:FindingRow[]}
export type StudyLayout={figures:StudyGraphic[];tables:ResearchTable[];moments:StudyMoment[];findings?:FindingTable[]}
export type ResearchSkill = {
  id: string
  version: number
  name: string
  goal: string
  kind: SkillKind
  keywords: string[]
  exclusions: string[]
  questions: string[]
  instructions: string
  gapMinutes: number
  chart: ChartType
  analyses?:AnalysisKey[]
  dimensions?: ResearchDimension[]
  focus?: 'both' | 'self' | 'other'
  grouping?: 'episode' | 'day' | 'message'
  literature?: string
  intent?:ResearchIntent
  style?:WritingStyle
  anchor?:string
  background?:string
  narrative?:string
  builtin?: boolean
}
export type ResearchMetric = {
  label: string; value: string; detail?: string
  phrase?:{text:string;sender:'self'|'other';scope:'all'|'supported'}
}
export type ResearchChart = { type: ChartType; title: string; caption: string; labels: string[]; series: { name: string; values: number[] }[]; unit?: string }
export type ResearchTable = { title: string; headers: string[]; rows: string[][] }
export type ResearchEvidence = { id: string; sender: 'self' | 'other'; at: string; text: string; label: string }
export type ResearchSection = { heading: string; paragraphs: string[]; chapterIndex?:number; figureKeys?:string[] }
export type ResearchPoint={id:string;at:string;sender:'self'|'other';text:string}
export type ResearchLead = ResearchDimension & {question:string;terms:string[]}
export type ResearchFact = {subject:string;finding:string;sourceIds:string[]}
export type ResearchChapter={title:string;angle:string;ids:string[];compare?:[string,string];interval?:string;points:ResearchPoint[];question?:string;facts?:ResearchFact[]}
export type Investigation={chapters:ResearchChapter[];trace:string[];calls:number;tokens:number;fallback?:string;insufficient?:boolean;questions?:string[];phraseMetrics?:ResearchMetric[]}
export type ResearchReference = { title: string; url?: string; note?: string; source?: 'catalog'|'crossref'|'archive' }
export type SemanticEvent = { id: string; label: string; stance: 'support' | 'counter' | 'unclear'; reason: string }
export type Extraction = SemanticEvent & { sourceIds: string[]; subject: string; outsideTopic?:boolean }
export type ResearchEvent = Extraction & { sender: 'self' | 'other'; at: string; sceneId?:string }
export type SourceTurn = {sender:'self'|'other'; text:string;at?:string}
export type StoryMaterial = {id:string; turns:SourceTurn[]}
export type ResearchCoverage = {
  total: number; readable: number; keywordHits: number; reviewed: number; batches: number
  cached: number; accepted: number; rejected: number; uncertain: number; merged: number
}
export type ResearchResult = {
  layout?:StudyLayout
  investigation?:Investigation
  mode?: ResearchMode
  coverage?: ResearchCoverage
  events?: ResearchEvent[]
  literatureNote?: string
  caseStudy?: boolean
  repaired?: boolean
  edited?:boolean
  editFailed?:boolean
  materials?:StoryMaterial[]
  title: string
  abstract: string
  metrics: ResearchMetric[]
  sections: ResearchSection[]
  charts: ResearchChart[]
  table: ResearchTable
  evidence: ResearchEvidence[]
  conclusion: string
  method: string
  limitations: string
  references: ResearchReference[]
}
export type ResearchReport = ResearchResult & {
  id: string
  skill: ResearchSkill
  contactId: string
  contactName: string
  start: string
  end: string
  messageCount: number
  createdAt: string
  ai: boolean
  demo: boolean
  reviewed: boolean
  authorError?: string
}
