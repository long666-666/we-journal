import { Fragment, type ReactNode } from 'react'
import type { StudyGraphic } from '../../domain/research/types'

type Props = { chart: StudyGraphic; wide: boolean }
type Data = Props & { w: number }
const rose = 'var(--rp-rose,#dc7086)'
const blue = 'var(--rp-blue,#6389b8)'
const gold = 'var(--rp-gold,#e4a05e)'
const ink = 'var(--rp-ink,#403834)'
const faint = 'var(--rp-faint,#e9e2da)'
const muted = 'var(--rp-muted,#817671)'
const colors = [rose, blue, gold, 'var(--rp-sage,#61998f)', 'var(--rp-violet,#94779e)', muted]
const color = (i:number) => colors[i % colors.length]
const format = new Intl.NumberFormat('zh-CN', {maximumFractionDigits:2})
const n = (x:number) => format.format(x)
const unit = (v:number, suffix:string) => n(v) + (suffix && suffix!=='%'?' ':'') + suffix
const short = (s:string, length:number) => Array.from(s).length<=length?s:Array.from(s).slice(0,length-1).join('')+'…'
const sum = (numbers:number[]) => numbers.reduce((a,b)=>a+b,0)
const maxOf = (numbers:number[]) => numbers.reduce((a,b)=>Math.max(a,b),0)
const items = (count:number) => Array.from({length:count},(_,i)=>i)
const ok = (v:number) => Number.isFinite(v)&&v>=0

// Keep drawing primitives self-contained. Export removes IDs and links, so a
// fill or line must never depend on a URL, definition or a neighbouring SVG.
function Frame({chart,w,h=204,children}:{chart:StudyGraphic;w:number;h?:number;children:ReactNode}) {
  const description = chart.kind==='calendar'||chart.kind==='scatter'||chart.kind==='flow'
    ? chart.insight
    : chart.series.map(s=>s.name+' '+s.values.map((v,j)=>
      (chart.kind==='box'?'':chart.labels[j]+' ')+unit(v,chart.unit)).join('，')).join('。')
  return <svg role="img" aria-label={chart.title+'。'+description} viewBox={'0 0 '+w+' '+h}
    style={{display:'block',width:'100%',height:'auto',fontFamily:'Georgia, "Noto Serif SC", SimSun, serif',fontVariantNumeric:'tabular-nums'}}
    fill={ink} fontSize={w>400?12.4:11.4}>
    <title>{chart.title}</title>{children}
  </svg>
}

function scale(peak:number) {
  // Integer axes never show fractional counts. Choose a 1/2/2.5/5/10 step.
  if(peak<=5&&Number.isInteger(peak))return {top:Math.max(1,peak),ticks:Math.max(1,peak)}
  const order=10**Math.floor(Math.log10(peak/4||1))
  const step=[1,2,2.5,5,10].map(k=>k*order).find(v=>v>=peak/4&&(!Number.isInteger(peak)||Number.isInteger(v)))??order*10
  const ticks=Math.max(1,Math.ceil(peak/step))
  return {top:ticks*step,ticks}
}
type GridProps={left:number;right:number;upper:number;lower:number;top:number;ticks:number;percent?:boolean}
function Grid({left,right,upper,lower,top,ticks,percent}:GridProps) {
  return <>{items(ticks+1).map(i=>{
    const y=lower-(lower-upper)*i/ticks
    return <g key={i}>
      <line x1={left} y1={y} x2={right} y2={y} stroke={i?faint:muted} strokeWidth={i?.8:.65}/>
      <text x={left-7} y={y+3.6} textAnchor="end" fill={muted}>{n(top*i/ticks)}{percent?'%':''}</text>
    </g>
  })}</>
}
function Legend({chart,w,first=rose,top=10}:{chart:StudyGraphic;w:number;first?:string;top?:number}){
  const step=Math.min(118,(w-66)/chart.series.length)
  return <>{chart.series.map((s,i)=><g key={i} transform={'translate('+(w-8-step*(chart.series.length-i))+','+top+')'}>
    <rect width={12} height={7} rx={1} y={-3.5} fill={i?color(i):first}/>
    <text x={17} y={3.6} fill={ink}>{short(s.name,Math.floor((step-24)/12))}<title>{s.name}</title></text>
  </g>)}</>
}

function month(s:string,year:boolean){
  const match=/^(\d{2,4})[-/.](\d{1,2})$/.exec(s)
  return match?(year||Number(match[2])===1?match[1].slice(-2)+'.'+match[2]:Number(match[2])+'月'):s
}
function SeriesPlot({chart,w,wide}:Data){
  const {kind,series,labels}=chart
  const percent=kind==='curve', bars=kind==='histogram'
  const len=labels.length, solo=series.length===1
  const peak=maxOf(series.flatMap(s=>s.values))
  const {top,ticks}=percent?{top:100,ticks:4}:scale(peak)
  const left=percent?43:peak>=1000?49:37, right=w-(bars?8:24), lower=170, upper=34
  const span=(right-left)/Math.max(1,bars?len:len-1)
  const x=(i:number)=>left+span*(len===1||bars?i+.5:i)
  const y=(v:number)=>lower-(lower-upper)*v/top
  const first=bars&&solo?gold:rose
  const thresholdLabels=percent&&labels.some(s=>s.length>3)
  const every=Math.max(1,Math.ceil((thresholdLabels?57:bars?29:34)/span))
  const oneMinute=percent?labels.findIndex(s=>/^1\s*分(?:钟)?$/.test(s)):-1
  return <Frame chart={chart} w={w} h={thresholdLabels?220:204}>
    <Grid {...{left,right,upper,lower,top,ticks,percent}} />
    {!percent&&<text x={left} y={14} fill={muted}>{chart.unit}</text>}
    {oneMinute>=0&&<line x1={x(oneMinute)} x2={x(oneMinute)} y1={upper} y2={lower}
      stroke={muted} strokeDasharray="2 3" strokeWidth=".8"><title>一分钟以内</title></line>}
    {!solo&&<Legend chart={chart} w={w} first={first}/>}
    {series.map((s,j)=>{
      const pigment=j?color(j):first
      const path=s.values.map((v,i)=>(i?'L':'M')+x(i)+' '+y(v)).join(' ')
      const hi=s.values.indexOf(maxOf(s.values)), labelIndex=percent?len-1:hi
      const leftwards=x(labelIndex)>w*.64
      const direction=leftwards?-1:1
      const middle=labelIndex*2===len-1
      const dx=middle?0:20*direction
      const lineY=y(s.values[labelIndex])
      const callout=solo&&s.values[labelIndex]>0
      const marker=labels[hi]
      const peakLabel=bars&&/^\d\d?$/.test(marker)?Number(marker)+'–'+(Number(marker)+2)+'时':bars?short(marker,8):month(marker,true)
      return <g key={j}>
        {!bars&&<>
          {(solo||percent)&&<path d={path+' L'+x(len-1)+' '+lower+' L'+x(0)+' '+lower+' Z'} fill={pigment} opacity={solo?.14:.065}/>}
          <path d={path} fill="none" stroke={pigment} strokeWidth={wide?2.55:2.25} strokeLinejoin="round" strokeLinecap="round"/>
        </>}
        {s.values.map((v,i)=>{
          const tip=labels[i]+' · '+s.name+' '+unit(v,chart.unit)
          const band=span*.81/series.length
          if(bars)return <rect key={i} x={x(i)+(j-series.length/2)*band+.4} y={y(v)} width={Math.max(.2,band-.8)}
            height={lower-y(v)} fill={pigment} opacity={solo&&i!==hi?.55:.98}><title>{tip}</title></rect>
          return <circle key={i} cx={x(i)} cy={y(v)} r={i===labelIndex||i===oneMinute?3.7:len>28?1.5:2.7} fill={pigment}
            stroke="var(--rp-paper,#fff)" strokeWidth=".9"><title>{tip}</title></circle>
        })}
        {callout&&<g>
          <path d={'M'+x(labelIndex)+' '+(lineY-5)+' l'+dx+' -13'} fill="none" stroke={muted} strokeWidth=".75"/>
          <text x={x(labelIndex)+dx+direction*3} y={lineY-20} fill={ink} textAnchor={middle?'middle':leftwards?'end':'start'}
            fontWeight="600">{percent?'':peakLabel+'　'}{unit(s.values[labelIndex],chart.unit)}</text>
        </g>}
        {solo&&!bars&&wide&&len<=17&&!percent&&s.values.map((v,i)=>i!==hi&&v>0&&
          (Math.abs(i-hi)>1||v<peak*.80)?<text key={i} x={x(i)} y={y(v)-9} textAnchor="middle" fill={ink}>{n(v)}</text>:null)}
      </g>
    })}
    {labels.map((label,i)=>{
      if(len>1&&i!==len-1&&(i%every!==0||i>len-1-every))return null
      let text=kind==='area'?month(label,!i):label
      if(bars&&/^\d\d?(?:[:时点\-–~—]|$)/.test(label))text=label.match(/^\d+/)?.[0]+'时'
      return <text key={i} x={x(i)} y="189" textAnchor={i===len-1&&text.length>4?'end':'middle'} fill={muted}>
        {short(text,thresholdLabels?8:6)}<title>{label}</title></text>
    })}
    {thresholdLabels&&<text x={(left+right)/2} y="211" textAnchor="middle" fontSize="10.7" fill={muted}>按时间阈值分组</text>}
  </Frame>
}

function Balance({chart,w,wide}:Data){
  const {series,labels}=chart
  const space=Math.min(42,Math.max(25,174/labels.length))
  const labelWidth=wide?141:94, middle=w/2
  const half=(w-labelWidth)/2, available=half-(wide?60:43)
  const peak=maxOf(series.flatMap(s=>s.values))
  const cap=chart.unit==='%'?Math.min(100,Math.ceil(peak/10)*10):scale(peak).top
  const h=space*labels.length+31
  return <Frame chart={chart} w={w} h={h}>
    {series.map((s,i)=><g key={i} transform={'translate('+(i?w-half:half)+',13)'}>
      <text x={i?8:-8} y={0} textAnchor={i?'start':'end'} fill={color(i)} fontWeight="600">{short(s.name,10)}</text>
      <line x1="0" x2="0" y1={9} y2={h-17} stroke={faint}/>
    </g>)}
    {labels.map((label,i)=>{
      const y=25+(i+.5)*space
      const lines=linesOf(label,wide?10:7)
      return <g key={i}>
        {lines.map((s,k)=><text key={k} x={middle} y={y+(k-(lines.length-1)/2)*12+3.6} textAnchor="middle"
          fontSize={wide?12.6:11.2} fill={ink}>{s}<title>{label}</title></text>)}
        {series.map((s,j)=>{
          const v=s.values[i],length=available*v/cap,base=j?w-half:half,sign=j?1:-1
          const height=Math.min(13,space*.5)
          return <g key={j}>
            <rect x={j?base:base-length} y={y-height/2} width={length} height={height} rx="1.3" fill={color(j)}
              opacity={v===Math.max(...series.map(t=>t.values[i]))?.97:.65}><title>{label+' · '+s.name+' '+unit(v,chart.unit)}</title></rect>
            <text x={base+sign*(length+4)} y={y+3.7} fontSize={wide?12.8:10.7} textAnchor={j?'start':'end'} fill={ink}>
              {chart.unit==='%'?n(Number(v.toFixed(1)))+'%':n(v)}</text>
          </g>
        })}
      </g>
    })}
  </Frame>
}

function linesOf(s:string,limit:number) {
  const chars=Array.from(s)
  if(chars.length<=limit)return [s]
  const first=Math.min(limit,Math.ceil(chars.length/2))
  return [chars.slice(0,first).join(''),short(chars.slice(first).join(''),limit)]
}

function Waffle({chart,w,wide}:Data){
  const values=chart.series[0].values,total=sum(values)
  const count=total<=170?total:100
  const targetRows=wide?5:Math.max(1,Math.round(Math.sqrt(count/2.6)))
  const cols=Math.ceil(count/targetRows),rows=Math.ceil(count/cols)
  const step=Math.min(wide?29:25,(w-12)/cols,132/rows)
  let cumulative=0
  const fences=values.map(v=>Math.round((cumulative+=v)*count/total))
  const offset=(w-(cols-1)*step)/2
  const width=w/values.length
  const pigment=(i:number)=>values.length===3?[rose,gold,blue][i]:color(i)
  return <Frame chart={chart} w={w}>
    {items(count).map(i=>{
      const k=fences.findIndex(end=>end>i)
      return <circle key={i} cx={offset+i%cols*step} cy={72+(Math.floor(i/cols)-(rows-1)/2)*step} r={step*.389}
        fill={pigment(k)}><title>{chart.labels[k]+' · '+unit(values[k],chart.unit)}</title></circle>
    })}
    {values.map((v,i)=>{
      const x=width*(i+.5)
      return <g key={i}>
        <text x={x} y={159} textAnchor="middle" fontSize={wide?16:14} fill={pigment(i)} fontWeight="600">{unit(v,chart.unit)}</text>
        <text x={x} y={175} textAnchor="middle" fill={ink}>{short(chart.labels[i],Math.floor(width/12))}</text>
      </g>
    })}
    <text x={w/2} y={198} textAnchor="middle" fill={muted} fontSize={11}>{count===total?'每个点代表 1 '+chart.unit:'每个点约占总数的 1%'}</text>
  </Frame>
}

function Scatter({chart,w,wide}:Data){
  const points=chart.points!
  const left=40,right=w-14,upper=25,lower=165
  const sx=scale(maxOf(points.map(p=>p[0]))),sy=scale(maxOf(points.map(p=>p[1])))
  const x=(v:number)=>left+(right-left)*v/sx.top,y=(v:number)=>lower-(lower-upper)*v/sy.top
  // Repeated coordinates stay at the true value. Density is represented by
  // overlapping translucent points, not by jittering exact day counts.
  const pairs=new Map<string,{x:number;y:number;count:number}>()
  for(const [a,b] of points){
    const key=a+'|'+b
    if(!pairs.has(key))pairs.set(key,{x:a,y:b,count:0})
    pairs.get(key)!.count++
  }
  const meanX=sum(points.map(p=>p[0]))/points.length,meanY=sum(points.map(p=>p[1]))/points.length
  const variance=sum(points.map(p=>(p[0]-meanX)**2))
  const slope=variance?sum(points.map(p=>(p[0]-meanX)*(p[1]-meanY)))/variance:0
  const intercept=meanY-slope*meanX
  const ends=slope?[(-intercept)/slope,(sy.top-intercept)/slope].sort((a,b)=>a-b):[0,sx.top]
  const begin=Math.max(0,ends[0]),end=Math.min(sx.top,ends[1])
  return <Frame chart={chart} w={w}>
    <Grid {...{left,right,upper,lower,...sy}}/>
    {items(sx.ticks+1).map(i=>{
      const u=sx.top*i/sx.ticks
      return <g key={i}>
        <line x1={x(u)} x2={x(u)} y1={upper} y2={lower} stroke={i?faint:muted} strokeWidth=".65"/>
        <text x={x(u)} y={lower+15} textAnchor="middle" fill={muted}>{n(u)}</text>
      </g>
    })}
    <text x={left} y={13} fill={blue}>{chart.labels[1]||'对方'} · {chart.unit}</text>
    <text x={(left+right)/2} y={199} textAnchor="middle" fill={rose}>我 · {chart.unit}</text>
    {[...pairs.values()].map((p,i)=><circle key={i} cx={x(p.x)} cy={y(p.y)} r={wide?3.5:3}
      fill={rose} fillOpacity={1-Math.pow(.57,p.count)}>
      <title>{'我 '+unit(p.x,chart.unit)+'，对方 '+unit(p.y,chart.unit)+'，共 '+p.count+' 天'}</title>
    </circle>)}
    {variance>0&&points.length>=5&&end>begin&&<line x1={x(begin)} x2={x(end)} y1={y(intercept+slope*begin)}
      y2={y(intercept+slope*end)} stroke={ink} strokeWidth="1.15" opacity=".87"><title>最小二乘拟合线</title></line>}
    <text x={right} y={13} fill={muted} textAnchor="end">{'n = '+n(points.length)}</text>
  </Frame>
}

function Calendar({chart,w,wide}:Data){
  const values=chart.series[0].values
  const peak=maxOf(values),origin=Date.parse(chart.labels[0]+'T00:00:00Z')
  const days=chart.labels.map(d=>Date.parse(d+'T00:00:00Z'))
  if(!days.every((v,i)=>Number.isFinite(v)&&v===origin+i*86400000))return null
  const start=(new Date(origin).getUTCDay()+6)%7
  const weeks=Math.ceil((start+days.length)/7)
  const bands=Math.ceil(weeks/(wide?83:53))
  const cols=Math.ceil(weeks/bands), pitch=Math.min(wide?19:18,(w-36)/cols)
  const rowHeight=7*pitch+28
  const left=25+(w-36-pitch*cols)/2,h=bands*rowHeight+31
  const strength=(v:number)=>v ? .25+.74*Math.sqrt(v/peak) : 0
  return <Frame chart={chart} w={w} h={h}>
    {items(bands).map(b=>{
      const first=b*cols,last=Math.min(weeks,(b+1)*cols)
      let previous=-100
      return <g key={b} transform={'translate('+left+','+(21+b*rowHeight)+')'}>
        {['一','三','五','日'].map((d,i)=><text key={d} x={-6} y={pitch*(i*2+.5)+3}
          textAnchor="end" fontSize={Math.min(11,pitch*1.49)} fill={muted}>{d}</text>)}
        {items(last-first).map(col=>{
          const date=new Date(origin+Math.max(0,(first+col)*7-start)*86400000)
          const next=new Date(+date+6*86400000)
          if(col>0&&date.getUTCMonth()===next.getUTCMonth()&&date.getUTCDate()!==1)return null
          const stamp=(date.getUTCDate()===1||col===0)?date:next
          const text=(!col||stamp.getUTCMonth()===0)?stamp.getUTCFullYear().toString().slice(2)+'.'+String(stamp.getUTCMonth()+1).padStart(2,'0'):(stamp.getUTCMonth()+1)+'月'
          const x=col*pitch
          if(x-previous<31||(last-first-col)*pitch<20&&col>0)return null
          previous=x
          return <text key={col} x={x} y={-6} fontSize="10.6" fill={muted}>{text}</text>
        })}
        {items((last-first)*7).map(i=>{
          const ix=first*7+i-start
          if(ix<0||ix>=values.length)return null
          const v=values[ix]
          return <rect key={ix} x={Math.floor(i/7)*pitch} y={i%7*pitch} width={pitch*.86} height={pitch*.86}
            fill={v?rose:faint} rx={pitch*.13} opacity={v?strength(v):.64}>
            <title>{chart.labels[ix]+'　'+unit(v,chart.unit)}</title></rect>
        })}
      </g>
    })}
    <g transform={'translate('+w/2+','+(h-13)+')'}>
      <text x={-46} y={4} fill={muted} textAnchor="end">0</text>
      {items(6).map(i=><rect key={i} x={-39+i*13} y={-5.5} width="10.5" height="10.5" rx="1.7"
        fill={i?rose:faint} opacity={i?strength(i*peak/5):.64}/>)}
      <text x={42} y={4} fill={muted}>{unit(peak,chart.unit)}</text>
    </g>
  </Frame>
}

function Rank({chart,w,wide}:Data){
  const {labels,series}=chart
  const left=wide?166:106,right=w-(wide?80:51)
  const peak=maxOf(series.flatMap(s=>s.values))
  const dy=Math.min(44,Math.max(25,170/labels.length))
  const top=series.length>1?21:7
  return <Frame chart={chart} w={w} h={top+dy*labels.length+7}>
    {series.length>1&&<Legend chart={chart} w={w}/>}
    {labels.map((label,i)=>{
      const y=top+(i+.5)*dy
      const lines=linesOf(label,wide?12:8)
      return <g key={i}>
        {lines.map((s,k)=><text key={k} x={left-8} y={y+(k-(lines.length-1)/2)*12+3.6} textAnchor="end"
          fill={ink}>{s}<title>{label}</title></text>)}
        {series.map((s,j)=>{
          const v=s.values[i], length=(right-left)*v/peak
          const band=Math.min(14,(dy-5)/series.length),center=y+(j-(series.length-1)/2)*band
          return <g key={j}>
            <rect x={left} y={center-band*.42} width={length} height={band*.84} rx="1.5"
              fill={series.length===1?gold:color(j)} opacity={series.length===1&&v!==peak?.64:.95}>
              <title>{label+' · '+s.name+' '+unit(v,chart.unit)}</title></rect>
            <text x={left+length+5} y={center+3.4} fontSize={wide?12:10.8} fill={ink}>{unit(v,chart.unit)}</text>
          </g>
        })}
      </g>
    })}
  </Frame>
}

// Label positions are spread independently from the value axis. Leader lines
// retain exact heights even when several categories share the same value.
function arranged(values:number[],low:number,high:number,gap:number){
  const order=items(values.length).sort((a,b)=>values[a]-values[b])
  const y=values.slice()
  order.forEach((idx,k)=>y[idx]=Math.max(y[idx],k===0?low:y[order[k-1]]+gap))
  order.reverse().forEach((idx,k)=>y[idx]=Math.min(y[idx],k===0?high:y[order[k-1]]-gap))
  return y
}
function Slope({chart,w,wide}:Data){
  const {labels,series}=chart
  const high=Math.max(190,labels.length*24+22),left=wide?192:127,right=w-left
  const peak=maxOf(series.flatMap(s=>s.values))
  const y=series.map(s=>s.values.map(v=>high-v/peak*(high-33)))
  const location=y.map(side=>arranged(side,34,high,23))
  return <Frame chart={chart} w={w} h={high+12}>
    {series.map((s,j)=><g key={j}>
      <text x={j?right:left} y={13} textAnchor="middle" fill={muted}>{short(s.name,wide?20:9)}</text>
      <path d={'M'+(j?right:left)+' 25V'+high} stroke={faint}/>
    </g>)}
    {labels.map((label,i)=><g key={i}>
      <line x1={left} x2={right} y1={y[0][i]} y2={y[1][i]} stroke={color(i)} strokeWidth={1.8} opacity=".88"/>
      {series.map((s,j)=>{
        const x=j?right:left,d=j?1:-1,tag=location[j][i],v=s.values[i]
        const text=short(label,wide?10:7)
        return <g key={j}>
          <line x1={x} x2={x+11*d} y1={y[j][i]} y2={tag} stroke={color(i)} strokeWidth=".7"/>
          <circle cx={x} cy={y[j][i]} r="3.1" fill={color(i)} stroke="var(--rp-paper,#fff)" strokeWidth=".8">
            <title>{s.name+' · '+label+' '+unit(v,chart.unit)}</title></circle>
          <text x={x+14*d} y={tag+3.6} textAnchor={j?'start':'end'} fontSize={wide?12.4:10.5}>
            {j?<><tspan fill={color(i)} fontWeight="600">{unit(v,chart.unit)}</tspan><tspan fill={ink}>{'  '+text}</tspan></>:
              <><tspan fill={ink}>{text+'  '}</tspan><tspan fill={color(i)} fontWeight="600">{unit(v,chart.unit)}</tspan></>}
          </text>
        </g>
      })}
    </g>)}
  </Frame>
}

function Box({chart,w,wide}:Data){
  const {series}=chart
  const gap=Math.min(72,Math.max(47,148/series.length))
  const left=wide?137:79,right=w-24
  const peak=maxOf(series.map(s=>s.values[4]))
  const {top,ticks}=scale(peak)
  // Long pauses can compress a box into a single hairline. For that case,
  // display an explicitly labelled square-root axis, including a true zero.
  const skewed=peak>120&&series.every(s=>s.values[3]<peak/6)
  const x=(v:number)=>left+(skewed?Math.sqrt(v/top):v/top)*(right-left)
  const marks=skewed?[0,.01,.0625,.25,.5625,1].map(f=>Math.round(top*f)):items(ticks+1).map(i=>top*i/ticks)
  const base=24+gap*series.length
  return <Frame chart={chart} w={w} h={base+32}>
    {marks.map(v=><g key={v}>
      <line x1={x(v)} x2={x(v)} y1={18} y2={base} stroke={faint}/>
      <text x={x(v)} y={base+15} textAnchor="middle" fill={muted}>{n(v)}</text>
    </g>)}
    <text x={left} y={12} fill={muted}>{chart.unit}{skewed?' · 横轴采用平方根刻度':''}</text>
    {series.map((s,j)=>{
      const [min,a,mid,b,max]=s.values.map(x)
      const y=24+gap*(j+.5)
      return <g key={j} transform={'translate(0,'+y+')'}>
        <title>{s.name+'　'+s.values.map(a=>unit(a,chart.unit)).join(' / ')}</title>
        <text x={left-9} y={4} textAnchor="end" fill={ink}>{short(s.name,wide?10:5)}</text>
        <path d={'M'+min+' -7v14 M'+max+' -7v14 M'+min+' 0H'+a+' M'+b+' 0H'+max} stroke={color(j)} strokeWidth="1.2"/>
        <rect x={a} y={-10} height={20} width={b-a} fill={color(j)} fillOpacity=".24" stroke={color(j)}/>
        <line x1={mid} x2={mid} y1={-11} y2={11} stroke={ink} strokeWidth="1.6"/>
        <text x={mid} y={-15} textAnchor={mid>right-31?'end':'middle'} fill={ink} fontSize={wide?11.7:10.5}>
          {'中位 '+unit(s.values[2],chart.unit)}</text>
      </g>
    })}
  </Frame>
}

function Flow({chart,w,wide}:Data){
  const {labels,series}=chart
  const outgoing=series.map(s=>sum(s.values)),incoming=labels.map((_,j)=>sum(series.map(s=>s.values[j])))
  const gap=11,left=wide?152:111,right=w-left,h=Math.max(204,labels.length*35+32)
  const scale=(h-36-gap*(labels.length-1))/sum(outgoing)
  const start=(totals:number[])=>totals.map((_,i)=>27+sum(totals.slice(0,i))*scale+i*gap)
  const leftBase=start(outgoing),rightBase=start(incoming)
  const rightY=rightBase.slice()
  const ly=arranged(leftBase.map((a,i)=>a+outgoing[i]*scale/2),28,h-9,18)
  const ry=arranged(rightBase.map((a,i)=>a+incoming[i]*scale/2),28,h-9,18)
  const mid=(left+right)/2
  return <Frame chart={chart} w={w} h={h}>
    <text x={left} y="13" textAnchor="middle" fill={muted}>前一个话题</text>
    <text x={right} y="13" textAnchor="middle" fill={muted}>接着聊到</text>
    {series.map((s,i)=>{
      let cursor=leftBase[i]
      return s.values.map((v,j)=>{
        if(!v)return null
        const y=cursor,z=rightY[j],size=v*scale
        cursor+=size;rightY[j]+=size
        const d='M'+left+' '+y+' C'+mid+' '+y+' '+mid+' '+z+' '+right+' '+z+' v'+size+
          ' C'+mid+' '+(z+size)+' '+mid+' '+(y+size)+' '+left+' '+(y+size)+'Z'
        return <path key={i+'-'+j} d={d} fill={color(i)} opacity=".37">
          <title>{labels[i]+' → '+labels[j]+'　'+unit(v,chart.unit)}</title></path>
      })
    })}
    {labels.map((label,i)=><Fragment key={i}>
      <rect x={left-5} y={leftBase[i]} width={5} height={outgoing[i]*scale} fill={color(i)}/>
      <rect x={right} y={rightBase[i]} width={5} height={incoming[i]*scale} fill={color(i)}/>
      {[0,1].map(j=>{
        const side=j?right+5:left-5,dir=j?1:-1
        const value=(j?incoming:outgoing)[i],at=(j?ry:ly)[i],center=(j?rightBase:leftBase)[i]+value*scale/2
        return <g key={j}>
          <line x1={side} x2={side+dir*6} y1={center} y2={at} stroke={color(i)} strokeWidth={.7}/>
          <text x={side+dir*9} y={at+3.5} textAnchor={j?'start':'end'} fontSize={wide?12:10.6} fill={ink}>
            {short(label,wide?9:7)+' '+n(value)}<title>{label+'　'+unit(value,chart.unit)}</title></text>
        </g>
      })}
    </Fragment>)}
  </Frame>
}

export default function StudyPlot({chart,wide}:Props){
  const {series,kind,labels,points}=chart
  const props={chart,wide,w:wide?710:340}
  if(kind==='scatter')return points?.length&&points.every(pair=>pair.length===2&&pair.every(ok))?<Scatter {...props}/>:null
  if(!series.length||series.some(s=>!s.values.every(ok))||!series.some(s=>s.values.some(v=>v>0)))return null
  if(kind==='box')return series.every(s=>s.values.length===5&&s.values.every((v,i,a)=>!i||v>=a[i-1]))?<Box {...props}/>:null
  if(!labels.length||series.some(s=>s.values.length!==labels.length))return null
  switch(kind){
    case 'area':
    case 'histogram':
    case 'curve':
      if(kind==='curve'&&series.some(s=>s.values.some((v,i,a)=>v>100||(i>0&&v<a[i-1]))))return null
      return <SeriesPlot {...props}/>
    case 'waffle':return series.length===1&&series[0].values.every(Number.isInteger)?<Waffle {...props}/>:null
    case 'calendar':return series.length===1?<Calendar {...props}/>:null
    case 'balance':
      if(chart.unit==='%'&&series.some(s=>s.values.some(v=>v>100)))return null
      return series.length===2?<Balance {...props}/>:<Rank {...props}/>
    case 'slope':return series.length===2?<Slope {...props}/>:null
    case 'flow':return series.length===labels.length?<Flow {...props}/>:null
    case 'rank':return <Rank {...props}/>
    default:return null
  }
}

