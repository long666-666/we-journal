import assert from 'node:assert/strict'
import {test} from 'node:test'
import {authorPlan, createPlan} from '../server/researchModel.mjs'

const skill = {
  name:'总说要出门', goal:'说过的旅行计划，后来怎么样了？', kind:'topic', chart:'paired', gapMinutes:45,
  keywords:[], exclusions:[], instructions:'只记见到的计划和进展，区分想去与出发。', questions:['临时改过哪些计划？'],
  focus:'both', intent:'study', dimensions:[{name:'临时改期',rule:'说好的时间后来改动了。'}],
}
const cards = [
  {key:'monthly',kind:'area',title:'最常谈旅行的月份',caption:'按自然月统计',insight:'春天提得最多。'},
  {key:'overlap',kind:'waffle',title:'双方都提到的日子',caption:'按本地日期统计',insight:'双方都提到的有 8 天。'},
  {key:'time-1',kind:'timeline',title:'改期的那天',caption:'时间仅表示消息间隔',insight:'约好后临时换了日期。'},
]
const input = {
  skill,messageCount:100,start:'2025-01-01',end:'2025-05-30',
  result:{editorial:true,method:'按有记录的日期统计。',limitations:'实际行程未必发在聊天里。',
    observations:[{sender:'self',label:'改期',subject:'周末',reason:'临时改约到周末。'},
      {sender:'other',label:'下次',subject:'春游',reason:'又提起那趟春游。'}],
    metrics:[{label:'共同聊到',value:'8 天'}],
    outline:[{title:'又改了',angle:'临时改约的经过',indices:[1]},{title:'后来',angle:'再提起春游',indices:[2]}]},
}
const plan = (patch={})=>authorPlan({...input,result:{...input.result,figures:cards,...patch}})
const draft = {title:'说好的春游',abstract:'我们都还惦记着。',conclusion:'等你有空就出发。',
  sections:[{heading:'日历上又挪了一格',paragraphs:['刚定好出发的日子，我就改了主意。']},
    {heading:'终于又提起了',paragraphs:['你提起那趟春游时，我也记得。我们在 {{m1}} 里都提到过它。']}]}
const withKeys = (...keys)=>({...draft,sections:draft.sections.map((s,i)=>({...s,figureKeys:keys[i]}))})
const methods=['months','shared','mix','hours','activity','calendar','shift','sequence','responses','spread','comparison','moments']

test('analysis selection is optional, validated and portable across revisions',()=>{
  const creator=createPlan({goal:skill.goal})
  assert.equal(creator.parse(skill).skill.analyses,undefined)
  for(const key of methods)assert.ok(creator.prompt.includes(key))
  const chosen=creator.parse({...skill,analyses:['months','mix','months','responses']}).skill
  assert.deepEqual(chosen.analyses,['months','mix','responses'])
  assert.deepEqual(createPlan({goal:'保持图表，改用随笔',previous:chosen}).payload.previous.analyses,chosen.analyses)
  for(const analyses of [null,'months',['duration'],['constructor'],[{key:'mix'}],Array(13).fill('months')]){
    assert.throws(()=>creator.parse({...skill,analyses}),{status:502})
    assert.throws(()=>createPlan({goal:skill.goal,previous:{...skill,analyses}}),{status:400})
  }
})

test('writing sends compact verified figure summaries only, with no raw series, metadata or source IDs',()=>{
  const mapped=cards.map(c=>({...c,sourceId:'archive-message-1',raw:'personal-note',points:[[0,1]],series:[{name:'hidden'}]}))
  const current=plan({figures:mapped})
  assert.deepEqual(current.payload.figures,cards)
  assert.match(current.prompt,/figureKeys/)
  assert.match(current.prompt,/分母/)
  assert.doesNotMatch(JSON.stringify(current.payload),/archive-message-|personal-note|hidden/)
  assert.equal(plan({figures:[{...cards[0],caption:'联系 wxid_private'}]}).payload.figures[0].caption,'联系 〔已隐去〕')
  for(const figures of ['abc',null,[cards[0],cards[0]],Array(15).fill(cards[0]),...[
    {key:'https://bad.invalid'}, {key:'bad_key'},{key:'k'.repeat(65)}, {kind:'<svg>'}, {title:'<script>run()</script>'},
    {caption:'x'.repeat(401)}, {insight:'x'.repeat(401)},
  ].map(x=>[{...cards[0],...x}])])assert.throws(()=>plan({figures}),{status:400})
})

test('a saved topic-transition title cannot block writing or a retry; private inferences stay out of optional plots',()=>{
  const sequence={key:'sequence',kind:'flow',title:'话题是怎么拐弯的？',insight:'先聊英雄，再约开黑。',caption:'统计对话中的话题变化。'}
  const unsuitable={...cards[0],insight:'根据聊天推断对方是不是弯的'}
  const current=plan({figures:[sequence,unsuitable]})
  assert.deepEqual(current.payload.figures,[{...sequence,title:'我们从什么话题聊到了什么？'}])
  assert.doesNotMatch(JSON.stringify(current.payload),/是不是弯的/)
  assert.deepEqual(current.parse(withKeys(['sequence','monthly'],[])).sections[0].figureKeys,['sequence'])
  assert.throws(()=>createPlan({goal:'根据聊天推断对方是不是弯的'}),{status:400})
})

test('unknown, duplicate and malformed model plot choices cannot discard the article or invent facts',()=>{
  const current=plan()
  const raw=withKeys(['bad','monthly','monthly',null,3,'time-1','overlap'],['monthly','overlap','missing'])
  const parsed=current.parse(raw)
  assert.deepEqual(parsed.sections.map(s=>s.figureKeys),[['monthly','time-1'],['overlap']])
  assert.match(parsed.sections[1].paragraphs[0],/8 天/)
  assert.deepEqual(current.parse(raw,true).sections.map(s=>s.figureKeys),parsed.sections.map(s=>s.figureKeys))
  assert.match(current.parse(raw,true).sections[1].paragraphs[0],/\{\{m1\}\}/)
  assert.deepEqual(current.parse(withKeys('time-1',[{key:'monthly'},'unknown'])),current.parse(draft))
  assert.throws(()=>current.parse({...draft,abstract:'突然有 70 天。'}),{status:502})
  const edited=current.parse(withKeys(['overlap'],['time-1']),false,parsed.sections)
  assert.deepEqual(edited.sections.map(s=>s.figureKeys),parsed.sections.map(s=>s.figureKeys))
  const missing=current.parse(draft,false,parsed.sections)
  assert.deepEqual(missing.sections.map(s=>s.figureKeys),parsed.sections.map(s=>s.figureKeys))
})

test('independent sections and draft assembly keep approved suggestions and no figures means the legacy shape',()=>{
  const raw=withKeys(['overlap','time-1'],['overlap','monthly'])
  const part=plan({sectionOnly:true,outline:input.result.outline.slice(0,1)}).parse({sections:raw.sections.slice(0,1)})
  assert.deepEqual(part.sections[0].figureKeys,['overlap','time-1'])
  const assembled=plan({drafts:raw.sections})
  assert.deepEqual(assembled.payload.drafts.map(s=>s.figureKeys),[['overlap','time-1'],['monthly']])
  assert.deepEqual(assembled.parse(draft).sections.map(s=>s.figureKeys),[['overlap','time-1'],['monthly']])
  assert.deepEqual(assembled.parse(withKeys([],['time-1'])).sections.map(s=>s.figureKeys),[undefined,['time-1']])
  for(const figures of [undefined,[]]){
    const legacy=plan({figures})
    assert.equal(legacy.payload.figures,undefined)
    assert.doesNotMatch(legacy.prompt,/figureKeys/)
    assert.deepEqual(legacy.parse(raw),legacy.parse(draft))
  }
})
