import { Fragment } from 'react'

type Person = { id: string; name: string; total: number; activeDays: number; months: number[] }
type Props = { people: Person[] }

const inks = ['#172F43', '#286F70', '#993F35', '#AF844B', '#7D96A4']
const rule = '#CCD4D4'
const axis = '#536674'
const figureStyle = { display: 'block', width: '100%', height: 'auto', fontFamily: 'Georgia, "Noto Serif SC", SimSun, serif', fontVariantNumeric: 'tabular-nums' }
const fmt = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 })

function shortName(name: string, limit: number) {
  const letters = Array.from(name)
  return letters.length > limit ? letters.slice(0, limit - 1).join('') + '…' : name
}

// Different glyphs keep intersecting lines identifiable in a monochrome print.
function RankMark({ index, x, y }: { index: number; x: number; y: number }) {
  return <g transform={`translate(${x} ${y})`} fill={inks[index]} stroke="white" strokeWidth="1.1">
    {index === 0 ? <circle r="4.3" />
      : index === 1 ? <path d="M0 -5.3 L5.3 0 0 5.3 -5.3 0Z" />
      : index === 2 ? <rect x="-3.9" y="-3.9" width="7.8" height="7.8" />
      : index === 3 ? <path d="M0 -5.1 L5 4 -5 4Z" />
      : <circle r="3.5" fill="white" stroke={inks[index]} strokeWidth="2" />}
  </g>
}

export function MonthlyRanks({ people }: Props) {
  const cohort = people.slice(0, 5)
  // Retain the yearly cohort's order on ties. An absent month has no rank.
  const ranks = Array.from({ length: 12 }, (_, m) => cohort
    .filter(p => p.months[m] > 0)
    .sort((a, b) => b.months[m] - a.months[m]))
  const x = (m: number) => 53 + m * 51
  const y = (rank: number) => cohort.length === 1 ? 99 : 46 + rank * 106 / (cohort.length - 1)
  return <svg viewBox="0 0 640 200" role="img" aria-label="年度高频联系人内部的逐月消息量排名，无消息的月份不参与排名" style={figureStyle} fill={inks[0]} fontSize="11.5">
    {!cohort.length ? <text x="320" y="103" textAnchor="middle">暂无可比较的联系人</text> : <>
      {cohort.map((p, i) => <g key={p.id} transform={`translate(${17 + i * 125} 14)`}>
        <title>{p.name}</title>
        <line x1="0" y1="0" x2="23" y2="0" stroke={inks[i]} strokeWidth="2" />
        <RankMark x={11.5} y={0} index={i} />
        <text x="30" y="4" fontSize="12">{shortName(p.name, 7)}</text>
      </g>)}
      {cohort.map((_, i) => <g key={i}>
        <text x="32" y={y(i) + 4} textAnchor="end" fill={axis}>第 {i + 1} 名</text>
        <line x1="43" x2="625" y1={y(i)} y2={y(i)} stroke={rule} strokeWidth=".8" strokeDasharray="2 3" />
      </g>)}
      {ranks.map((rows, m) => <g key={m}>
        {!rows.length && <text x={x(m)} y="103" textAnchor="middle" fill={axis}>—</text>}
        <text x={x(m)} y="174" textAnchor="middle" fill={rows.length ? inks[0] : axis}>{m + 1} 月</text>
      </g>)}
      {cohort.map((p, i) => {
        const points = ranks.map(r => r.indexOf(p))
        const path = points.map((rank, m) => {
          if (rank < 0) return ''
          if (!m || points[m - 1] < 0) return `M${x(m)} ${y(rank)}`
          const mid = (x(m - 1) + x(m)) / 2
          return `C${mid} ${y(points[m - 1])},${mid} ${y(rank)},${x(m)} ${y(rank)}`
        }).join(' ')
        return <g key={p.id}>
          <path d={path} fill="none" stroke={inks[i]} strokeWidth="2.1" />
          {points.map((rank, m) => rank < 0 ? null : <g key={m}>
            <title>{p.name} · {m + 1} 月 · {fmt.format(p.months[m])} 条 · 第 {rank + 1} 名</title>
            <RankMark x={x(m)} y={y(rank)} index={i} />
          </g>)}
        </g>
      })}
      <text x="12" y="196" fill={axis} fontSize="10.7">{cohort.length === 1
        ? '本年度只有一位联系人，标记仅表示有消息的月份。'
        : '仅在以上联系人中排序。同量时沿用年度顺序，无记录处断线。'}</text>
    </>}
  </svg>
}

function scale(max: number) {
  const unit = Math.max(1, 10 ** Math.floor(Math.log10(max / 4)))
  const step = ([1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].map(v => v * unit)
    .find(v => Number.isInteger(v) && v * 4 >= max) ?? unit * 10)
  const count = Math.ceil(max / step)
  return { ticks: Array.from({ length: count + 1 }, (_, i) => i * step), end: count * step }
}

type Box = { x: number; y: number; w: number; h: number }
const intersects = (a: Box, b: Box) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y

export function FrequencyScatter({ people }: Props) {
  const active = people.filter(p => p.activeDays > 0 && p.total > 0)
  if (!active.length) return <svg viewBox="0 0 320 240" style={figureStyle} role="img" aria-label="暂无联系人数据">
    <text x="160" y="120" textAnchor="middle" fill={axis} fontSize="12">暂无联系人数据</text>
  </svg>
  const xScale = scale(active.reduce((v, p) => Math.max(v, p.activeDays), 0))
  const yScale = scale(active.reduce((v, p) => Math.max(v, p.total / p.activeDays), 0))
  const left = 44, bottom = 194, top = 35, right = 299
  const x = (n: number) => left + n / xScale.end * (right - left)
  const y = (n: number) => bottom - n / yScale.end * (bottom - top)
  const points = active.map((p, i) => ({
    p, x: x(p.activeDays), y: y(p.total / p.activeDays), r: 10 * Math.sqrt(p.total / active[0].total),
    color: inks[i] ?? inks[4],
  }))
  // Place only the labels that fit. The complete figures remain in the adjacent table.
  const occupied: Box[] = points.map(pt => ({ x:pt.x - pt.r - 1, y:pt.y - pt.r - 1, w:pt.r * 2 + 2, h:pt.r * 2 + 2 }))
  const labels = points.slice(0, 5).map(({p, x, y, r}) => {
    const text = shortName(p.name, 5)
    const w = Array.from(text).length * 11 + 4, h = 14
    const spot = [[x + r + 3, y - h / 2], [x - r - 3 - w, y - h / 2], [x - w / 2, y - r - h - 2], [x - w / 2, y + r + 2]]
      .map(([x, y]) => ({ x, y, w, h }))
      .find(b => b.x >= left && b.x + w < 319 && b.y > 19 && b.y + h < bottom && !occupied.some(a => intersects(a, b)))
    if (!spot) return null
    occupied.push(spot)
    return <text key={p.id} x={spot.x + w / 2} y={spot.y + 11} textAnchor="middle" fill={inks[0]}>{text}</text>
  })

  return <svg viewBox="0 0 320 240" style={figureStyle} fill={axis} fontSize="11" role="img"
    aria-label={`${active.length} 位联系人的活跃天数与每活跃日平均消息数，圆面积表示全年消息量`}>
    <text x="3" y="13" fill={inks[0]}>每活跃日消息数（条）</text>
    <text x="317" y="13" textAnchor="end" fontSize="10.5">圆面积表示全年消息量</text>
    {yScale.ticks.map(n => <Fragment key={n}>
      <line x1={left} x2={right + 10} y1={y(n)} y2={y(n)} stroke={n ? rule : axis} strokeWidth=".7" />
      <text x={left - 6} y={y(n) + 3.6} textAnchor="end">{n >= 10000 ? fmt.format(n / 10000) + '万' : fmt.format(n)}</text>
    </Fragment>)}
    {xScale.ticks.map(n => <Fragment key={n}>
      <line x1={x(n)} x2={x(n)} y1={top - 9} y2={bottom} stroke={n ? rule : axis} strokeWidth=".7" strokeDasharray={n ? '2 3' : undefined} />
      <text x={x(n)} y={bottom + 15} textAnchor="middle">{n}</text>
    </Fragment>)}
    <text x={(left + right) / 2} y="231" textAnchor="middle" fill={inks[0]}>活跃天数（天）</text>
    {points.map(({ p, x, y, r, color }, i) => <circle key={p.id} cx={x} cy={y} r={r} fill={color}
      fillOpacity={i < 5 ? .78 : .42} stroke={color} strokeWidth=".55">
      <title>{p.name} · {p.activeDays} 天 · 每活跃日 {fmt.format(p.total / p.activeDays)} 条 · 共 {fmt.format(p.total)} 条</title>
    </circle>)}
    {labels}
  </svg>
}
