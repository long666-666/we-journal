import {after,test} from 'node:test'
import assert from 'node:assert/strict'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {createServer} from 'vite'
const vite=await createServer({configFile:false,server:{middlewareMode:true,hmr:false,watch:null},optimizeDeps:{noDiscovery:true}})
after(()=>vite.close())
const {default:StudyPlot}=await vite.ssrLoadModule('/src/features/research/StudyPlot.tsx')
const chart=(kind,labels,values,unit='条',extra={})=>({kind,key:kind,title:'测试图',labels,
  series:values.map((values,i)=>({name:i?'对方':'我',values})),unit,caption:'统计方法',insight:'简要观察',...extra})
const render=(chart,wide=false)=>renderToStaticMarkup(createElement(StudyPlot,{chart,wide}))
const names=['聊起新话题','正准备出发','说走就走','以后再说','路上的所见所闻']
const dates=Array.from({length:374},(_,i)=>new Date(Date.UTC(2025,9,18+i)).toISOString().slice(0,10))
const fixtures=[
  chart('area',Array.from({length:13},(_,i)=>new Date(Date.UTC(2025,10+i,1)).toISOString().slice(0,7)),[[2,0,0,0,0,10,95,93,67,71,89,9,1]]),
  chart('balance',names,[[28.5,24.5,16.8,15,11.4],[42.5,17.8,23,16.1,12.2]],'%'),
  chart('waffle',['只有我','两人都有','只有对方'],[[27,44,18]],'天'),
  chart('histogram',Array.from({length:12},(_,i)=>2*i+'–'+(2*i+2)+'时'),[[2,1,1,0,5,18,20,9,44,88,42,18]]),
  chart('scatter',[],[],'条',{points:Array.from({length:89},(_,i)=>[i%14,(i%14+Math.floor(i%9)*3)%20])}),
  chart('curve',['10秒','30秒','1分钟','5分钟','10分钟','30分钟','1小时','6小时'],[[3.2,14.5,30.4,44,50.2,57,82.9,92.1]],'%'),
  chart('slope',names,[[1,19,23,37,20],[1.1,46.1,19.5,9,24.3]],'%'),
  chart('box',['最小','Q1','中位','Q3','最大'],[[0,8,17,50,91],[1,27,36,88,143]],'秒'),
  chart('rank',names,[[148,108,76,60,45]]),
  chart('flow',names,[[0,3,6,4,2],[9,0,2,1,2],[0,0,0,6,7],[8,5,0,0,3],[8,4,2,0,0]]),
  chart('calendar',dates,[dates.map((_,i)=>i%11===0||i%9===4?(i*19)%27:0)]),
]
test('the print chart library renders compact and full-width SVG without IDs, external resources or invalid coordinates',()=>{
  for(const data of fixtures)for(const wide of [false,true]){
    const output=render(data,wide)
    assert.match(output,/role="img"/,data.kind)
    assert.ok(output.includes('viewBox="0 0 '+(wide?710:340)+' '),data.kind)
    assert.doesNotMatch(output,/NaN|Infinity|undefined|url\(|\bid=|<script|href=|<foreignObject|\b(?:height|width)="-/)
    assert.match(output,/var\(--rp-/)
  }
})
test('day dots are literal up to 170 observations and proportions beyond it',()=>{
  const dots=values=>render(chart('waffle',['甲','乙','丙'],[values],'天'))
  assert.equal(dots([27,44,18]).match(/<circle /g).length,89)
  assert.equal(dots([50,100,20]).match(/<circle /g).length,170)
  const large=dots([77,47,47])
  assert.equal(large.match(/<circle /g).length,100)
  assert.match(large,/每个点约占总数的 1%/)
  assert.match(large,/77 天/)
})
test('calendar retains every date, duplicate scatter points remain at their true coordinate, and the flow reports the sums',()=>{
  const calendar=render(fixtures.at(-1),true)
  assert.equal((calendar.match(/<title>\d{4}-\d{2}-\d{2}/g)??[]).length,dates.length)
  const scatter=render(chart('scatter',[],[],'条',{points:[[0,12],[0,12],[0,12],[0,2]]}))
  assert.equal(scatter.match(/<circle /g).length,2)
  assert.match(scatter,/共 3 天/)
  const flow=render(chart('flow',['提问','回答'],[[0,3],[2,0]]))
  assert.match(flow,/提问 → 回答　3 条/)
  assert.match(flow,/回答 → 提问　2 条/)
  assert.equal(flow.match(/<path /g).length,2)
})
test('long-tailed reply times use a clearly disclosed scale and short ranges stay linear',()=>{
  assert.match(render(chart('box',[],[[0,3,16,25,1650],[1,10,23,32,1200]],'秒')),/平方根刻度/)
  assert.doesNotMatch(render(fixtures[7]),/平方根刻度/)
})
test('bad input is never drawn as a credible visual comparison',()=>{
  for(const bad of [
    chart('waffle',['我'],[[5.5]]),chart('waffle',['我'],[[0]]),chart('area',['一','二'],[[2]]),chart('curve',['一','二'],[[60,20]],'%'),
    chart('calendar',['2025-01-01','2025-01-03'],[[2,4]]),chart('balance',['我'],[[101],[99]],'%'),
    chart('rank',['我'],[[NaN]]),chart('histogram',['我'],[[-1]]),chart('box',[],[[0,20,18,30,55]]),
    chart('scatter',[],[],'条',{points:[[4,Infinity]]}),chart('flow',['一','二'],[[1,2]]),
  ])assert.equal(render(bad),'',bad.kind)
  const escaped=render(chart('area',['<script>x</script>'],[[10]]))
  assert.doesNotMatch(escaped,/<script>/)
})

