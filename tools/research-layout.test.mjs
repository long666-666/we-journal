import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'

const vite = await createServer({
  configFile:false, server:{middlewareMode:true, hmr:false, watch:null}, optimizeDeps:{noDiscovery:true},
})
after(() => vite.close())
const {buildLayout, enrichReport} = await vite.ssrLoadModule('/src/domain/research/layout.ts')
const skill = {kind:'topic', goal:'我们聊什么？', questions:[], intent:'study', grouping:'message', gapMinutes:20}
const scope = {contactId:'fictional-pair', start:'2024-11-01', end:'2025-03-31'}
const stamp = offset => new Date(Date.UTC(2025,0,1,0,0,offset)).toISOString().slice(0,19)
function message(id, at, sender='self', text='虚构的对话') {
  return {id, at, sender, text, contactId:scope.contactId}
}
function event({id, at, sender}, label='约时间') {
  return {id, at, sender, label, sourceIds:[id], stance:'support', subject:'测试计划', reason:''}
}
const figure = (book, key) => book?.figures.find(f => f.key === key)
const replies = book => book?.tables.find(t => t.headers.includes('接话人'))

test('month and day axes keep the calendar gaps over New Year and omit rejected evidence', () => {
  const days = ['2024-11-30', '2024-11-30', '2025-01-01', '2025-02-01', '2025-02-02', '2025-02-03']
  const events = days.map((date,i) => event(message('m'+i, date+'T14:03:0'+i, i%2 ? 'other' : 'self')))
  const ignored = event(message('skip','2024-12-05T12:01:00'))
  const book = buildLayout(skill, {events:[...events.reverse(), {...ignored,stance:'counter'},
    {...ignored,stance:'unclear'}, {...ignored,outsideTopic:true}]}, scope)
  const months = figure(book,'months')
  assert.deepEqual(months.labels, ['24/11','24/12','25/01','25/02'])
  assert.deepEqual(months.series[0].values, [2,0,1,3])
  const calendar = figure(book,'calendar')
  assert.equal(calendar.labels.length, 66)
  assert.equal(calendar.labels[0], days[0])
  assert.equal(calendar.labels.at(-1), days.at(-1))
  assert.equal(calendar.series[0].values[0], 2)
  assert.ok(calendar.series[0].values.slice(1,32).every(v => v === 0))
  assert.deepEqual(calendar.series[0].values.slice(-3), [1,1,1])
  assert.deepEqual(figure(book,'shared').series[0].values, [2,1,2])
  assert.deepEqual(book.tables.find(t => t.headers.includes('月份')).rows.map(r => r.slice(0,3)),
    [['2025 / 02','3','3 天'],['2024 / 11','2','1 天'],['2025 / 01','1','1 天']])
})

test('topic shares have independent denominators for each author and hide small comparisons', () => {
  const events = Array.from({length:13}, (_,i) => event(message('t'+i,stamp(i*3600),i<5?'self':'other'),
    i<4 || (i>=5 && i<8) ? '约时间' : '选目的地'))
  const book = buildLayout(skill,{events},scope)
  const mix = figure(book,'mix')
  assert.deepEqual(mix.labels, ['约时间','选目的地'])
  assert.deepEqual(mix.series.map(s => s.values), [[80,20],[37.5,62.5]])
  assert.deepEqual(figure(book,'comparison').series[0].values, [7,6])
  assert.deepEqual(figure(book,'hours').series[0].values, [2,2,2,2,2,2,1,0,0,0,0,0])
  assert.equal(figure(buildLayout(skill,{events:events.slice(1)},scope),'mix'), undefined)
})

// For each opportunity the same author writes two relevant lines, then one
// final text. Only that last text starts the clock. A non-text reply cannot
// shorten it. A last, right-censored opportunity must not enter any denominator.
function conversation() {
  const rows = [], events = []
  const mine = [5,10,30,60,120,300,600,1800,1801,2700]
  const theirs = [1,5,10,15,20,30,60,300,1800,1900]
  for (let i=0; i<20; i++) {
    const time = i*3600 + 30
    const sender = i%2 ? 'self' : 'other'
    const next = i%2 ? 'other' : 'self'
    const delay = (i%2 ? theirs : mine)[Math.floor(i/2)]
    const first = message('first'+i,stamp(time-20),sender)
    const second = message('second'+i,stamp(time-5),sender)
    rows.push(first, second, message('last'+i,stamp(time),sender))
    events.push(event(first), event(second))
    if (delay>2) rows.push(message('image'+i,stamp(time+1),next,'[图片]'))
    rows.push(message('next'+i,stamp(time+delay),next,'接上一句'))
  }
  const end = 20*3600
  const anchor = message('incomplete',stamp(end),'other')
  events.push(event(anchor))
  rows.push(anchor, message('early',stamp(end+1),'self'), message('tail',stamp(end+1799),'self'))
  const result = {events,coverage:{total:rows.length}}
  rows.push(message('notice',stamp(end+2000),'self','[系统消息] 合成通知'),
    {...message('stranger',stamp(end+3000)),contactId:'another-pair'},
    message('outside','2025-04-01T00:00:00'))
  return {rows:rows.reverse(),result}
}

test('reply table, cumulative thresholds and box plots agree on observation windows', () => {
  const {result,rows} = conversation()
  const book = buildLayout(skill,result,scope,rows)
  const answers = figure(book,'responses')
  assert.deepEqual(answers.labels,['10秒','30秒','1分','2分','5分','10分','30分'])
  assert.deepEqual(answers.series.map(s=>s.values),[[20,30,40,50,60,70,80],[30,60,70,70,80,80,90]])
  assert.deepEqual(replies(book).rows,[['我','10','40%','60%','80%'],['你','10','70%','80%','90%']])
  assert.deepEqual(figure(book,'spread').series.map(s=>s.values),[[5,25,90,375,1800],[1,10,20,60,1800]])
  // Extending the available observation time by one second reaches the
  // half-hour threshold. The fast reply in that last turn can now count.
  const complete = rows.map(m=>m.id==='tail'?{...m,at:stamp(20*3600+1800)}:m)
  assert.deepEqual(replies(buildLayout(skill,result,scope,complete)).rows[0],['我','11','45.5%','63.6%','81.8%'])
})

test('no or mismatched source archive preserves event-only figures and omits turn statistics', () => {
  const {result,rows} = conversation()
  for (const archive of [[],rows.filter(m=>m.id!=='next3'),rows.map(m=>m.id==='first1'?{...m,sender:'other'}:m),
    rows.map(m=>m.id==='second3'?{...m,id:'second4'}:m)]) {
    const book = buildLayout(skill,result,scope,archive)
    assert.ok(figure(book,'hours'))
    assert.equal(figure(book,'responses'),undefined)
    assert.equal(figure(book,'spread'),undefined)
    assert.equal(replies(book),undefined)
    assert.deepEqual(book.moments,[])
  }
  const report = {...result,...scope,skill}
  const updated = enrichReport(report,rows)
  assert.ok(figure(updated.layout,'responses'))
  assert.equal(report.layout,undefined)
  assert.equal(enrichReport(updated,[]),updated)
})

test('small samples, insufficient evidence and a mismatched date range do not create a study layout', () => {
  const {result} = conversation()
  assert.equal(buildLayout(skill,{events:result.events.slice(0,3)},scope),undefined)
  assert.equal(buildLayout(skill,{...result,investigation:{insufficient:true}},scope),undefined)
  assert.equal(buildLayout(skill,result,{...scope,start:'2025-01-02'}),undefined)
  assert.equal(buildLayout(skill,{...result,caseStudy:true},scope),undefined)
})

test('stage comparisons split by active dates and transitions skip long gaps and ambiguous anchors', () => {
  const events = Array.from({length:8},(_,day) => {
    const topics = day < 4 ? ['甲','乙','甲','丙'] : ['乙','丙','乙','甲']
    return topics.map((label,i) => event(message(day+'-'+i,stamp(day*2*86400+i*60),i%2?'other':'self'),label))
  }).flat()
  const book = buildLayout(skill,{events},scope)
  const shift = figure(book,'shift')
  assert.deepEqual(shift.labels,['甲','乙','丙'])
  assert.deepEqual(shift.series.map(s=>s.values),[[50,25,25],[25,50,25]])
  const matrix = book => figure(book,'sequence').series.map(s=>s.values)
  assert.deepEqual(matrix(book),[[0,4,4],[8,0,4],[0,4,0]])
  const ambiguous = [...events,{...events[0],label:'丙'}]
  assert.deepEqual(matrix(buildLayout(skill,{events:ambiguous},scope)),[[0,3,4],[8,0,4],[0,4,0]])
  const exactGap = events.map((e,i) => i===3 ? {...e,at:stamp(120+skill.gapMinutes*60)} : e)
  assert.deepEqual(matrix(buildLayout(skill,{events:exactGap},scope)),[[0,4,3],[8,0,4],[0,4,0]])
  assert.equal(figure(buildLayout({...skill,grouping:'day'},{events},scope),'sequence'),undefined)
})

test('a cited three-turn scene exposes only speaker order and 13 s / 10 s gaps', () => {
  const rows = [
    message('anchor-A',stamp(10),'other','虚构线路甲，请猜地名'),
    message('anchor-B',stamp(23),'self','我猜是虚构城？'),
    message('anchor-C',stamp(33),'other','确实是虚构城'),
    message('anchor-D',stamp(8400),'self','周五出发'),
  ]
  const events = rows.map((m,i)=>event(m,i===3?'约时间':'选目的地'))
  const chapter = {ids:rows.slice(0,3).map(r=>r.id),points:rows.slice(0,3),title:'猜测',angle:''}
  const result = {events,coverage:{total:rows.length},investigation:{chapters:[chapter]}}
  const moments = buildLayout(skill,result,scope,rows).moments
  assert.equal(moments.length,1)
  assert.equal(moments[0].chapter,0)
  assert.deepEqual(moments[0].turns,[{sender:'other',seconds:0},{sender:'self',seconds:13},{sender:'other',seconds:10}])
  assert.doesNotMatch(JSON.stringify(moments),/anchor-|2025-|虚构|fictional-pair/)
  assert.deepEqual(buildLayout(skill,result,scope).moments,[])
})
test('an overnight follow-up by the same person cannot borrow a reply from the next day',()=>{
  const {rows,result}=conversation()
  const old=message('previous-day','2024-12-31T11:00:00','other')
  const expanded={events:[event(old),...result.events],coverage:{total:result.coverage.total+1}}
  const book=buildLayout(skill,expanded,scope,[old,...rows])
  assert.deepEqual(replies(book).rows[0],['我','11','36.4%','54.5%','72.7%'])
})

test('a behaviour study preserves overlapping traits but counts distinct scenes only once',()=>{
  const rows=Array.from({length:4},(_,i)=>event(message('b'+i,stamp(86400*i)),'第一项'))
  const events=[...rows,{...rows[0],label:'第二项'}]
  const layout=buildLayout({...skill,intent:'behavior',anchor:'样例角色'},{events},scope)
  assert.deepEqual(figure(layout,'comparison').series[0].values,[4,1])
  assert.match(figure(layout,'comparison').insight,/在 4 件事里/)
})

