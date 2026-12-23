import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
const vite = await createServer({ configFile:false, server:{middlewareMode:true,hmr:false,watch:null}, optimizeDeps:{noDiscovery:true} })
after(()=>vite.close())
const { makeBlocks, sharingReport, default:Paper } = await vite.ssrLoadModule('/src/features/research/Paper.tsx')
const points = [
  {id:'secret-1',sender:'self',at:'2026-05-10T17:12:13',text:'等等我去拿手柄'},
  {id:'secret-2',sender:'other',at:'2026-05-10T17:52:13',text:'开始排队了哦'},
]
const plot = (title,values,type='bar')=>({title,type,labels:['第一个月','第二个月'],series:[{name:'我',values}],caption:'仅包含核对到的记录'})
const sample = {
  id:'secret-report',contactName:'小测试',contactId:'secret-person',start:'2026-05-01',end:'2026-06-30',
  createdAt:'2026-07-01T12:00:00',ai:true,reviewed:true,mode:'deep',messageCount:15001,
  coverage:{total:15001,readable:14002,reviewed:14002,batches:52,keywordHits:100,cached:2,accepted:79,merged:67,rejected:1,uncertain:4},
  skill:{id:'secret-skill',version:1,kind:'topic',goal:'一起玩游戏',name:'测试',instructions:'私有指令',keywords:['检索词'],questions:[],exclusions:[],chart:'bar',gapMinutes:30},
  title:'我们约好开黑的那天',abstract:'小测试和我一起打游戏。',conclusion:'后来谁也没再催。',
  method:'分批阅读',limitations:'没有游戏后台记录',references:[{title:'方法说明',url:'https://doi.org/10.0000/example'},
    {title:'扩展',url:'https://example.com/private?key=secret-person'}],
  metrics:[],table:{title:'汇总',headers:['项目','合计'],rows:[]},
  charts:[plot('全是零',[0,0]),plot('有数据',[1,2]),plot('单个点',[0,2],'line'),plot('尺寸不符',[2])],
  sections:[{heading:'开场',paragraphs:['这章没有绑定。']},{heading:'两个时间',paragraphs:['这一章有消息。'],chapterIndex:0}],
  events:[{...points[0],sourceIds:['secret-1','secret-extra'],label:'约队',reason:'非公开的说明',stance:'support',subject:'游戏'}],
  evidence:[{...points[1],label:'约队'}],materials:[{id:'secret-material',turns:[{sender:'self',text:'这是另一条私密内容'}]}],
  investigation:{calls:26,tokens:34567,trace:['私有回查过程'],chapters:[
    {title:'排队前后',angle:'私有思路',ids:points.map(p=>p.id),compare:points.map(p=>p.id),interval:'40 分钟',points:[points[1],points[0],points[0]]},
  ]},
}
const markup = blocks=>blocks.map(b=>renderToStaticMarkup(b.content)).join('')
function visit(node, onButton) {
  if(Array.isArray(node)) return node.forEach(x=>visit(x,onButton))
  if (!node?.props) return
  if (node.type==='button' && node.props.onClick) onButton(node.props)
  visit(node.props.children,onButton)
}
test('personal edition links selected messages in chronological order and distinguishes chat gaps from activity',()=>{
  const ids=[]
  const blocks=makeBlocks(sample,id=>ids.push(id))
  const html=markup(blocks)
  assert.match(html,/我与小测试/)
  assert.match(html,/15,001 条非系统消息/)
  assert.match(html,/14,002 条可读文字/)
  assert.match(html,/2026.05.01 — 2026.06.30/)
  assert.ok(html.indexOf('两个时间')<html.indexOf('排队前后'))
  assert.ok(html.indexOf(points[0].text)<html.indexOf(points[1].text))
  assert.match(html,/40 分钟/)
  assert.match(html,/不能据此推算游戏时长/)
  assert.doesNotMatch(html,/全是零|单个点|尺寸不符|私有回查过程|secret-[12]/)
  assert.match(html,/有数据/)
  for (const block of blocks) visit(block.content,button=>button.onClick())
  assert.deepEqual(ids,points.map(p=>p.id))
  const reader=renderToStaticMarkup(createElement(Paper,{report:sample,onOpenChat:()=>{}}))
  assert.match(reader,/<details class="rp-trail"[^>]*><summary>研究过程/)
  assert.match(reader,/私有回查过程/)
})
test('default export uses an allow-list and strips sensitive material from prose, metadata, links and source references',()=>{
  const report={...sample,sections:[{heading:'小测试',paragraphs:[
    '小测试写道“开始排队了哦”，我说等等我去拿手柄。这是另一条私密内容。',
    'secret-extra secret-report secret-material secret-skill secret-1 17:52:13 [S1] 13800001111 test@example.org wxid_abc',
  ]}]}
  const share=sharingReport(report)
  const html=markup(makeBlocks(share))
  assert.doesNotMatch(JSON.stringify(share)+html,/小测试|secret-|这是另一条私密内容|开始排队了哦|等等我去拿手柄|私有|检索词|排队前后|17:52:13|\[S1\]|13800001111|example\.org|wxid_/)
  assert.doesNotMatch(html,/data-private|<button|rp-timeline|rp-trail/)
  assert.match(html,/https:\/\/doi\.org\/10.0000\/example/)
  assert.match(html,/14,002 条可读文字/)
  assert.equal(share.investigation,undefined)
  assert.equal(share.events,undefined)
  assert.deepEqual(share.evidence,[])
  assert.equal(report.contactName,'小测试')
  const quoted=sharingReport(report,true)
  assert.match(markup(makeBlocks(quoted)),/开始排队了哦/)
  assert.doesNotMatch(JSON.stringify(quoted),/secret-|17:52:13|私有|小测试|等等我去拿手柄/)
})
test('legacy summary has no timeline; missing comparison endpoint cannot produce an interval',()=>{
  const legacy={...sample,investigation:undefined}
  assert.doesNotMatch(markup(makeBlocks(legacy,()=>{})),/rp-timeline|40 分钟/)
  const broken=structuredClone(sample)
  broken.investigation.chapters[0].compare[1]='not-in-this-chapter'
  assert.doesNotMatch(markup(makeBlocks(broken,()=>{})),/40 分钟/)
})
test('publication figures copy only anonymous data, follow their sections and never duplicate the old chart',async()=>{
  const {arrangeFigures}=await vite.ssrLoadModule('/src/features/research/StudyFigures.tsx')
  const chart=(key,kind)=>({key,kind,title:'小测试的图',insight:'两人共聊了 2 天',caption:'只看这段时间',note:'小测试 · secret-person',
    labels:['甲','乙'],series:[{name:'我',values:[1,2],private:'secret-2'}],unit:'条',sourceIds:['secret-extra'],measures:[{label:'私有指标',value:'secret-report'}]})
  const report={...sample,layout:{figures:[chart('hours','histogram'),chart('months','area')],tables:[],
    moments:[{chapter:0,guess:true,crossedMidnight:true,turns:[{sender:'self',seconds:0,text:'secret-1'},{sender:'other',seconds:13},{sender:'self',seconds:10}]}]},
    sections:[{...sample.sections[0],figureKeys:['months','secret-person']},{...sample.sections[1],figureKeys:['hours','months']}]}
  const share=sharingReport(report)
  const arranged=arrangeFigures(share)
  assert.deepEqual(arranged.map(slot=>slot.rows.flat().map(g=>g.key)),[['months'],['hours']])
  assert.deepEqual(arranged.map(slot=>slot.moments.length),[0,1])
  const html=markup(makeBlocks(share))
  assert.equal((html.match(/<figure /g)||[]).length,2)
  assert.doesNotMatch(html+JSON.stringify(share),/secret-|小测试|私有指标|data-private|sourceIds|<button/)
  assert.doesNotMatch(html,/有数据/)
  assert.match(html,/刚好跨过零点/)
  assert.match(html,/Fig. 2/)
})

test('a numeric display name cannot corrupt a calendar axis or change the count in a table',()=>{
  const dates=['2026-05-07','2026-05-08']
  const report={...sample,contactName:'7',layout:{figures:[{key:'calendar',kind:'calendar',unit:'条',labels:dates,
    series:[{name:'记录',values:[7,2]}],caption:'每天的记录',insight:'最多 7 条',title:'今年的日历'}],tables:[],moments:[]},
    table:{title:'汇总',headers:['项目','条数'],rows:[['约队','7']]}}
  const share=sharingReport(report)
  assert.deepEqual(share.layout.figures[0].labels,dates)
  assert.equal(share.table.rows[0][1],'7')
  assert.match(markup(makeBlocks(share)),/<svg/)
})

