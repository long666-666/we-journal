import { useMemo } from 'react'
import { ChevronRight, MessageCircleQuestion } from 'lucide-react'
import { scoreReview, type ReviewEvent } from '../../domain/archiveAssistant'
import { analyzeResearch } from '../../domain/research/analyze'
import { builtinSkills, effectiveSkill } from '../../domain/research/skills'
import type { Message } from '../../domain/types'
import './affinity-result.css'

const affinity = effectiveSkill(builtinSkills.find(skill => skill.kind === 'affinity')!)
const dimensions = affinity.dimensions.map(item => item.name)
const examples = ['先开口或发出邀约', '记得对方的近况', '花时间、帮忙或赴约', '倾听、安慰与支持']
const speaker = { self: '我', other: '对方' }
const signed = new Intl.NumberFormat('zh-CN', { signDisplay: 'exceptZero', maximumFractionDigits: 2 })
const points = (value: number | null) => value === null ? '—' : signed.format(value)

interface Props {
  messages: Message[]
  events?: ReviewEvent[]
  sourceIds: Map<string, string>
  onOpenChat: (id: string) => void
  onAsk: (question: string, ids?: string[]) => void
  busy: boolean
  index: number
  onChoose: (index:number)=>void
}

type Example = {
  day: string
  actor: Message['sender']
  dimension: string
  ids: string[]
  summary?: string
  signal?: ReviewEvent['signals'][number]
}

function resultFor(messages: Message[], events: ReviewEvent[] | undefined, sourceIds: Map<string, string>) {
  if (events === undefined) {
    const result = analyzeResearch(affinity, messages)
    const evidence: Example[] = result.evidence.map(item => ({
      day: item.at.slice(0, 10), actor: item.sender, dimension: item.label, ids: [item.id],
    }))
    return {
      scores: result.metrics.slice(0, 2).map(metric => ({ value: metric.value, days: '' })),
      rows: result.table.rows.map(([, mine, theirs]) => [mine + ' 天', theirs + ' 天']),
      evidence,
    }
  }
  const scores = [scoreReview(events, 'self'), scoreReview(events, 'other')]
  const evidence: Example[] = events.flatMap(event => event.signals.map(signal => ({
    day: event.day, actor: signal.sender, dimension: dimensions[signal.dimension],
    summary: event.summary, signal,
    ids: [...new Set(signal.sourceIds.flatMap(id => sourceIds.get(id) ?? []))],
  })))
  return {
    scores: scores.map(item => ({ value: points(item.score), days: item.score === null ? '依据不足' : '共观察 ' + item.days + ' 天' })),
    rows: dimensions.map((_, i) => scores.map(item => points(item.dimensions[i]))),
    evidence,
  }
}

export default function AffinityResult({ messages, events, sourceIds, onOpenChat, onAsk, busy, index, onChoose }: Props) {
  const ai = events !== undefined
  const { scores, rows, evidence } = useMemo(() => resultFor(messages, events, sourceIds), [messages, events, sourceIds])
  const byId = useMemo(() => new Map(messages.map(message => [message.id, message])), [messages])
  const current = evidence[index] ?? evidence[0]
  const quotes = current?.ids.flatMap(id => byId.get(id) ?? []) ?? []

  return <section className="affinity-result" aria-label={ai ? '言外 AI 互动分' : '本地互动指数'}>
    <table>
      <thead><tr>
        <th scope="col">{ai ? '言外 AI 互动分' : '本地互动指数'}
          <small>{ai ? '−100 至 +100，分项为原始净值' : '0 至 100 分，分项为出现天数'}</small>
        </th>
        {scores.map(({ value, days }, i) => <th scope="col" key={i}>
          {i ? '对方' : '我'}<strong>{value}</strong>{days && <small>{days}</small>}
        </th>)}
      </tr></thead>
      <tbody>{rows.map((row, i) => <tr key={dimensions[i]}>
        <th scope="row">{dimensions[i]}<small>{examples[i]}</small></th>
        {row.map((value, side) => <td key={side}>{value}</td>)}
      </tr>)}</tbody>
    </table>
    <details className="affinity-method">
      <summary>分数怎么算？</summary>
      <p>{ai
        ? 'AI 结合上下文标出正向和负向线索。每项按天求平均净值，四项等权汇总后按对数刻度换算总分。横线表示依据不足。'
        : '本机按关键词和开聊间隔识别互动。同一个人同一项每天最多记一次。四项天数之和除以有实质文字交流的天数，再除以 4，换算成百分制。'}</p>
      <p>本地指数反映出现频率，AI 互动分反映正负线索，两者不能直接比较。分数不代表喜欢的概率，也不会改动手记。</p>
    </details>
    {current ? <div className="affinity-example">
      <label>原话依据
        <select value={evidence[index] ? index : 0} disabled={busy} onChange={event => onChoose(Number(event.target.value))}>
          {evidence.map((item, i) => <option key={i} value={i}>
            {i + 1}. {item.day}　{speaker[item.actor]}　{item.dimension}
          </option>)}
        </select>
      </label>
      {current.summary && <p>{current.summary}</p>}
      {current.signal && <small>正向强度 {current.signal.positive}　负向强度 {current.signal.negative}</small>}
      {quotes.map(message => <button className="affinity-quote" type="button" key={message.id} disabled={busy}
        onClick={() => onOpenChat(message.id)} title="回到这条聊天">
        <span><small>{speaker[message.sender]}　{message.at.slice(0, 16).replace('T', ' ')}</small>
          <span>{message.text}</span></span><ChevronRight size={16} aria-hidden="true" />
      </button>)}
      {quotes.length === 0 && <p>当前范围内找不到这条原话。</p>}
      {current.signal && quotes.length > 0 && <button type="button" className="button" disabled={busy} onClick={() => onAsk(
        `好感度依据：${current.day}，${speaker[current.actor]}在「${current.dimension}」这一项的判断依据是什么？请结合当时的原话解释，并说明还有哪些可能。`,
        current.signal?.sourceIds,
      )}><MessageCircleQuestion size={16} aria-hidden="true" />追问依据</button>}
    </div> : <p className="affinity-empty">{ai ? '这段聊天缺少可判断的互动线索。' : '当前范围内没有找到可引用的互动，试试其他日期。'}</p>}
  </section>
}
