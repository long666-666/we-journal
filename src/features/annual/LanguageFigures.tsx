import type { AnnualInvites, AnnualLanguage } from '../../domain/annualLanguage'
import type { AnnualTopic } from '../../domain/annualReport'

const palette = ['#205e62', '#9c4032', '#375776', '#b78845', '#718586']
const ink = '#183349'
const ramp = ['#edece6', '#d2e2de', '#9fc8c1', '#549b97', '#246d70', '#16394c']
const number = new Intl.NumberFormat('zh-CN')

export function WeekHeatmap({ grid }: { grid: number[][] }) {
  const max = Math.max(1, ...grid.flat())
  return <svg viewBox="0 0 660 185" role="img" aria-label="一周各时段的消息量热力图">
    {Array.from({ length: 24 }, (_, hour) => <g key={hour}>
      <text x={49 + hour * 25.4} y="12" textAnchor="middle" fontSize="10" fill={hour < 5 || hour === 23 ? '#a04436' : ink}>{String(hour).padStart(2, '0')}</text>
    </g>)}
    {grid.map((row, day) => <g key={day} transform={'translate(0 ' + (19 + day * 19.5) + ')'}>
      <text x="2" y="13" fill={ink} fontSize="11">周{'一二三四五六日'[day]}</text>
      {row.map((count, hour) => <rect key={hour} x={37 + hour * 25.4} width="23.6" height="17.8" rx="1"
        fill={ramp[Math.ceil(Math.sqrt(count / max) * 5)]}>
        <title>周{'一二三四五六日'[day]} {hour} 时 · {number.format(count)} 条</title></rect>)}
    </g>)}
    <text x="37" y="175" fontSize="10.5" fill="#637576">横轴为消息发送时间，红色标注夜间时段。颜色越深，消息越多。</text>
    {ramp.map((color, i) => <rect key={color} x={481 + i * 16} y={166} width="15" height="9" fill={color} />)}
    <text x="474" y="175" fontSize="10" textAnchor="end" fill={ink}>0</text>
    <text x="584" y="175" fontSize="10" fill={ink}>{number.format(max)} 条</text>
  </svg>
}

export function TopicMatrix({ topics }: { topics: AnnualTopic[] }) {
  const max = Math.max(1, ...topics.flatMap(topic => topic.months))
  return <svg viewBox={'0 0 660 ' + (28 + 26 * topics.length)} role="img" aria-label="各主题每月的消息数和主要命中词">
    <g fontSize="10.8" fill="#586e77">
      <text x="0" y="13">主题</text><text x="91" y="13" textAnchor="end">条数</text>
      {topics[0].months.map((_, i) => <text key={i} x={119 + i * 29} y="13" textAnchor="middle">{i + 1}月</text>)}
      <text x="472" y="13">常见提法</text>
    </g>
    {topics.map((topic, i) => <g key={topic.label} transform={'translate(0 ' + (23 + 26 * i) + ')'}>
      <text x="0" y="15" fontSize="11.6" fill={ink}>{topic.label}</text>
      <text x="91" y="15" textAnchor="end" fontSize="11.8" fontFamily="Georgia" fill={ink}>{number.format(topic.count)}</text>
      {topic.months.map((n, m) => {
        const weight = Math.ceil(Math.sqrt(n / max) * 5)
        return <g key={m}><rect x={105 + 29 * m} width="27" height="23" fill={ramp[weight]} />
          {n > 0 && <text x={118.5 + 29 * m} y="15" fontSize={n >= 1000 ? 8.5 : 10} textAnchor="middle" fill={weight >= 4 ? 'white' : ink}>{n}</text>}
        </g>
      })}
      <text x="472" y="15" fontSize="11.6" fill={ink}>{topic.terms.join('、')}</text>
    </g>)}
  </svg>
}

export function InvitationFlow({ invites }: { invites: AnnualInvites }) {
  const { total, categories, phrase } = invites
  const gap = 23
  const height = 92 + gap * (categories.length - 1)
  let sum = 0
  return <svg role="img" viewBox={'0 0 660 ' + (height + 26)} aria-label={'“' + phrase + '”的邀约用途'}>
    <text x="18" y={height / 2 + 5} fill={ink} fontSize="24" fontWeight="700">「{phrase}」</text>
    <text x="31" y={height / 2 + 29} fill="#9c4032" fontSize="14">{number.format(total)} 次</text>
    <rect x="195" y={height / 2 - 33} width="6" height="92" fill={ink} />
    {categories.map(({ label, count }, i) => {
      const left = 13 + (height - 92) / 2 + sum
      const right = 13 + i * gap + sum
      const width = count / total * 92
      sum += width
      const color = label === '未能判断' ? '#909b9b' : palette[i]
      return <g key={label}>
        <path d={'M201 ' + left + ' C320 ' + left + ' 336 ' + right + ' 452 ' + right
          + ' v' + width + ' C336 ' + (right + width) + ' 320 ' + (left + width) + ' 201 ' + (left + width) + 'Z'} fill={color} fillOpacity=".65" />
        <rect x="452" y={right} width="7" height={Math.max(width, 1)} fill={color} />
        <text x="477" y={right + width / 2 + 5} fontSize="14" fill={ink}>{label}</text>
        <text x="643" y={right + width / 2 + 5} textAnchor="end" fontSize="14" fontWeight="700" fill={color}>{number.format(count)} 次</text>
      </g>
    })}
  </svg>
}

// Reserve each word's bounding box before placing another. Use a generous
// advance for ideographs so a different CJK font won't create overlaps in PDF.
export function WordCloud({ data }: { data: AnnualLanguage }) {
  const placed: { x: number; y: number; w: number; h: number }[] = []
  const max = data.words[0]?.count || 1
  return <svg viewBox="0 0 404 188" role="img" aria-label={data.exampleLabel + '词云'}>
    {data.words.map(({ word, count }, i) => {
      const size = Math.min(Math.round(11 + Math.sqrt(count / max) * 18), 288 / word.length)
      const w = size * Array.from(word).reduce((a, letter) => a + (/[a-z0-9]/.test(letter) ? .72 : 1.04), 0) + 8
      const h = size * 1.16 + 5
      for (let k = 0; k < 660; k++) {
        const a = k * 2.4
        const x = 202 + Math.cos(a) * Math.sqrt(k) * 8, y = 94 + Math.sin(a) * Math.sqrt(k) * 3.75
        if (x < w / 2 || x + w / 2 > 404 || y < h / 2 || y + h / 2 > 188) continue
        if (placed.some(p => 2 * Math.abs(p.x - x) < p.w + w && 2 * Math.abs(p.y - y) < p.h + h)) continue
        placed.push({ x, y, w, h })
        return <text key={word} x={x} y={y + size * .34} fill={palette[i % palette.length]} fontSize={size}
          textAnchor="middle" fontWeight={i < 5 ? 700 : 400}>{word}<title>{word} · {count} 条消息</title></text>
      }
      return null
    })}
  </svg>
}
