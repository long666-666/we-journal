import type { ReactNode } from 'react'
import type { AnnualView, AnnualPerson } from '../../domain/annualReport'
import type { AnnualStory } from '../../domain/annualNights'
import type { Message } from '../../domain/types'
import { AnnualCalendar, YearRing } from './ActivityCharts'
import { FrequencyScatter, MonthlyRanks } from './RelationFigures'
import { InvitationFlow, TopicMatrix, WeekHeatmap, WordCloud } from './LanguageFigures'
import { pad, type Chapter } from './PaperReader'

export type AnnualNarrative = { summary: string; findings: string[] }
const fmt = (n: number) => n.toLocaleString('zh-CN')
const pct = (n: number, total: number) => total ? (100 * n / total).toFixed(1) + '%' : '—'
const day = (at: string) => at.slice(5, 10).replace('-', '.')
const time = (at: string) => at.slice(11, 16)
const short = (text: string, max = 64) => {
  const chars = Array.from(text.trim().replace(/\s+/gu, ' '))
  return chars.length > max ? chars.slice(0, max - 1).join('') + '…' : chars.join('')
}
const median = (seconds: number | null) => seconds === null ? '—' : seconds < 60 ? Math.round(seconds) + ' 秒' : Math.round(seconds / 60) + ' 分'
const topBy = (people: AnnualPerson[], value: (person: AnnualPerson) => number) =>
  people.filter(p => value(p) > 0).sort((a, b) => value(b) - value(a))[0]
const pairs = <T,>(list: T[], size = 2) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size))

export function annualChapters(r: AnnualView, narrative: AnnualNarrative | null,
  onContact: (id: string) => void, onEvidence: (message: Message) => void): Chapter[] {
  const { people, year, nights, plans, language, starts } = r
  const invited = language.invites
  const total = r.messageCount, startCount = starts.self + starts.other
  const peopleById = new Map(people.map(p => [p.id, p]))
  const person = (id: string) => short(peopleById.get(id)?.name ?? '好友', 16)
  const direct = people.filter(p => p.kind === 'private')
  const top = direct[0], steady = topBy(direct, p => p.activeDays), night = topBy(direct, p => p.night)
  const cohort = people.slice(0, 5)
  const share = pct(cohort.reduce((sum, p) => sum + p.total, 0), total)
  const peak = r.peak < 0 ? '' : day(new Date(Date.UTC(+year, 0, 1 + r.peak)).toISOString())
  const hour = r.hourly.indexOf(Math.max(...r.hourly))
  const activeMonths = r.month.filter(Boolean).length
  const totals = [r.replies.self, r.replies.other].map(row => row.reduce((a, b) => a + b, 0))
  const busiest = r.month.indexOf(Math.max(...r.month))
  const latest = r.byNight.indexOf(Math.max(...r.byNight))
  const lateText = nights.goodnights ? '在 ' + nights.goodnights + ' 段说过晚安或准备入睡的对话里，我有 ' + nights.afterGoodnight + ' 次又接着聊了下去。' : ''
  const range = r.first && r.last ? r.first.at.slice(0, 10).replaceAll('-', '.') + ' — ' + r.last.at.slice(0, 10).replaceAll('-', '.') : ''
  const chapters: Chapter[] = []
  let figures = 0, tables = 0
  function add(id: string, title: string, label: string, ...blocks: ReactNode[]) {
    const actual = blocks.filter(Boolean)
    if (actual.length) chapters.push({ id, title, label, blocks: actual })
  }
  function caption(title: string, table = false) {
    return <h3 className="ar-caption"><span>{table ? '表 ' + pad(++tables) : '图 ' + pad(++figures)}</span>{title}</h3>
  }
  const contact = (p: AnnualPerson) => <button type="button" className="ar-link" onClick={() => onContact(p.id)} title={p.name}>{short(p.name, 14)}</button>
  const excerpt = (m: Message, limit = 62) => <button type="button" className="ar-quote" key={m.contactId + m.at + m.id}
    title="定位到这条聊天" onClick={() => onEvidence(m)}>
    <time>{time(m.at)}</time><b>{m.sender === 'self' ? '我' : short(person(m.contactId), 7)}</b><span>{short(m.text, limit)}</span>
  </button>
  const evidenceIds = new Set<Message>()
  function story(s: AnnualStory) {
    const across = day(s.from) !== day(s.to)
    const when = day(s.from) + '　' + time(s.from) + ' — ' + (across ? day(s.to) + ' ' : '') + time(s.to)
    const lines = s.evidence.filter(m => !evidenceIds.has(m))
    if (lines.length < 2 || !lines.some(m => m.sender === 'other') || !lines.some(m => m.sender === 'self')) return null
    lines.forEach(m => evidenceIds.add(m))
    return <section className="ar-case" key={s.id}>
      <div className="ar-case-meta"><strong>{person(s.contactId)}</strong><time>{when}</time><span>{s.themes.slice(0, 2).join(' · ') || '聊天片段'}</span></div>
      <div className="ar-lines">{lines.map(m => excerpt(m, 94))}</div>
    </section>
  }
  const brief = [
    people.length > 5 ? '消息量最多的五份档案占全部消息的 ' + share + '。' : '',
    startCount > 0 ? '私聊共开启 ' + fmt(startCount) + ' 次，其中 ' + pct(starts.other, startCount) + ' 由对方先发消息。' : '',
    lateText || (nights.sessions ? '有 ' + nights.nights + ' 个夜晚，双方在深夜仍有来回。' : ''),
  ].join('')

  add('cover', '年度概览', 'RESEARCH ARTICLE',
    <div className="ar-cover">
      <div className="ar-cover-hero">
        <div><div className="ar-eyebrow">年度特刊　 /　数字生活观察</div>
          <h2><em>{year}</em> 年度<br />个体社会交往<br />行为研究</h2>
          <p className="ar-en">Social Interaction Patterns<br />in Personal Correspondence</p>
          <p className="ar-dates">{range}</p>
        </div>
        <div><YearRing daily={r.daily} year={+year} />{caption('逐日消息量与年度峰值')}</div>
      </div>
      <div className="ar-abstract"><b>摘要</b><p>本期纳入 {fmt(people.length)} 份会话档案，共 {fmt(total)} 条消息。{brief}</p></div>
      <div className="ar-numbers">{[[fmt(total), '消息总量'], [fmt(direct.length), '私聊对象'], [fmt(r.activeDays), '活跃天数'], [fmt(r.textLength), '消息字符']].map(([value, label]) => <div key={label}><strong>{value}</strong><span>{label}</span></div>)}</div>
      {caption('聊天日历　/　每一格代表一天')}<AnnualCalendar daily={r.daily} year={+year} />
      <div className="ar-cover-foot"><div><b>观察记录　01</b><p>记录最密的一天是 {peak}，共有 {fmt(r.max)} 条消息{r.activeDays > 1 && '，相当于活跃日日均消息量的 ' + (r.max * r.activeDays / total).toFixed(1) + ' 倍'}。</p></div>
        <div><b>观察记录　02</b><p>{top ? <>与{person(top.id)}在 {top.activeDays} 天里交换了 {fmt(top.total)} 条消息，{direct.length > 1 ? '居私聊档案首位。' : '占本期消息的 ' + pct(top.total, total) + '。'}</> : <>本期只收录群聊，最常出现消息的时段是 {pad(hour)} 时。</>}</p></div></div>
    </div>)

  if (total < 3 && !narrative) return chapters
  add('time', '这一天，什么时候最热闹？', 'DAILY RHYTHMS',
    <><p className="ar-lead">消息高峰出现在 {pad(hour)}:00 至 {pad(hour)}:59，共 {fmt(r.hourly[hour])} 条。晚上 11 点到次日凌晨 5 点前，留下了 {fmt(r.night)} 条消息，占全部记录的 {pct(r.night, total)}。</p>
      {caption('星期与小时的交叉分布')}<WeekHeatmap grid={r.timeGrid} /></>,
    <div className="ar-pair ar-time">
      <div>{caption('工作日与周末的日内节律')}
        <div className="ar-hours">{[r.timeGrid.slice(0, 5), r.timeGrid.slice(5)].map((rows, i) => {
          const bins = r.hourly.map((_, h) => rows.reduce((sum, row) => sum + row[h], 0))
          const sum = bins.reduce((a, b) => a + b, 0)
          return <div key={i}><p>{i ? '周末' : '工作日'}<span>{sum ? pad(bins.indexOf(Math.max(...bins))) + ' 时达到峰值' : '无记录'}</span></p>
            <div>{bins.map((v, h) => <i key={h} style={{ height: pct(v, Math.max(1, ...bins)) }} title={h + ' 时 · ' + fmt(v) + ' 条'} />)}</div></div>
        })}</div><small className="ar-note">从左到右为 0—23 时，各行按自身最高值归一化。</small>
      </div>
      <div className="ar-aside"><b>一天的另一面</b><strong>{pct(r.night, total)}</strong>
        <p>{night ? <>私聊中，和{person(night.id)}的夜间消息最多，共 {fmt(night.night)} 条，占你们全部消息的 {pct(night.night, night.total)}。</> : '本期私聊没有留下夜间消息。'}</p>
        <small>发送时间只能描述聊天习惯，无法确定实际入睡时间。</small>
      </div>
    </div>,
    activeMonths > 1 && <>{caption('各月消息量　/　深夜时段用朱红标出')}
      <div className="ar-months">{r.month.map((n, i) => <div key={i}>
        <span>{n ? fmt(n) : '—'}</span>
        <i style={{height: pct(n, r.month[busiest])}}><b style={{height: n ? pct(r.byNight[i], n) : 0}} /></i>
        <small>{i + 1} 月</small>
      </div>)}</div>
      <p className="ar-observation">{busiest + 1} 月的聊天记录最多，共 {fmt(r.month[busiest])} 条。{r.night > 0 &&
        (busiest === latest ? '这个月同时也是深夜消息最多的月份' : '深夜消息最多的却是 ' + (latest + 1) + ' 月') + '，共有 ' + fmt(r.byNight[latest]) + ' 条。'}</p></>)

  if (people.length > 1) add('people', '谁常出现，谁陪你走过四季？', 'CONTACTS',
    <><p className="ar-lead">{direct.filter(p => p.months.every(Boolean)).length
      ? '有 ' + direct.filter(p => p.months.every(Boolean)).length + ' 位好友，十二个月里每个月都留下了消息。'
      : '本期有 ' + direct.length + ' 份私聊档案和 ' + (people.length - direct.length) + ' 份群聊档案。'}
      {steady && '其中，和' + person(steady.id) + '有消息往来的日子最多，共 ' + steady.activeDays + ' 天。'}</p>
      {caption('高频会话在各月的相对排名')}<MonthlyRanks people={cohort} /></>,
    <div className="ar-pair ar-rank"><div>{caption('高频会话与活跃日', true)}
      <table><thead><tr><th>会话</th><th>消息量</th><th>活跃日</th><th>占比</th></tr></thead><tbody>
        {cohort.map(p => <tr key={p.id}><td>{contact(p)}</td><td>{fmt(p.total)}</td><td>{p.activeDays}</td><td>{pct(p.total, total)}</td></tr>)}
      </tbody></table>
      <small className="ar-note">{r.sameNames ? '有 ' + r.sameNames + ' 组同名档案。数字后缀区分不同账号，未按昵称合并。' : '同一会话当天有消息即计一个活跃日。'}</small></div>
      <div>{caption('联系频率与聊天强度')}<FrequencyScatter people={cohort} /></div>
    </div>,
    activeMonths >= 3 && direct.length > 1 && <>{caption('常联系的朋友，在哪几个月聊得最密？')}
      <div className="ar-matrix">{direct.slice(0, 6).map(p => <div key={p.id}>
        <span>{short(p.name, 10)}</span>{p.months.map((n, i) => {
          const score = n / Math.max(...p.months)
          return <i key={i} style={{ background: n ? 'rgba(32, 105, 102,' + (.09 + .91 * score) + ')' : '#efede6', color: score > .6 ? 'white' : '#17344a' }} title={i + 1 + ' 月 · ' + n + ' 条'}>{n || '·'}</i>
        })}
      </div>)}</div>
      <small className="ar-note">每行从 1 月到 12 月，数字为当月消息数，颜色最深的是和这位好友聊得最多的月份。</small></>)

  if (startCount) add('rhythm', '这次，又是谁先开口？', 'CONVERSATIONS',
    <><p className="ar-lead">在 {fmt(startCount)} 次私聊开场里，我先开口 {fmt(starts.self)} 次，对方先开口 {fmt(starts.other)} 次。{top && '和' + person(top.id) + '聊天时，我先开口的比例是 ' + pct(top.starts.self, top.starts.self + top.starts.other) + '。'}</p>
      {caption('私聊发起方向与轮换发言间隔', true)}
      <table><thead><tr><th>好友</th><th>我先发</th><th>对方先发</th><th>开场比例　我 / 对方</th><th>间隔中位数</th></tr></thead><tbody>
        {direct.slice(0, 6).map(p => <tr key={p.id}><td>{contact(p)}</td><td>{fmt(p.starts.self)}</td><td>{fmt(p.starts.other)}</td>
          <td><div className="ar-balance"><i style={{ width: pct(p.starts.self, p.starts.self + p.starts.other) }} /></div></td><td>{median(p.medianReply)}</td></tr>)}
      </tbody></table>
      <small className="ar-note">每位好友的首条消息或相隔超过 4 小时后的第一条计为开场。朱红为我，青色为对方。间隔只统计同一段内双方交替发言的时间差。</small></>,
    totals.every(n => n >= 5) && <div className="ar-replies">
      {caption('换个人接话，通常要等多久？')}
      <div className="ar-reply-row"><b>我回好友　·　{fmt(totals[0])} 次</b><span>间隔</span><b>好友回我　·　{fmt(totals[1])} 次</b></div>
      {['不到 1 分钟', '1—3 分钟', '3—10 分钟', '10—30 分钟', '30—60 分钟', '1—4 小时'].map((label, i) =>
        <div className="ar-reply-row" key={label}>
          <div><span>{pct(r.replies.self[i], totals[0])}</span><i><em style={{ width: pct(r.replies.self[i], totals[0]) }} /></i></div>
          <span>{label}</span>
          <div><i><em style={{ width: pct(r.replies.other[i], totals[1]) }} /></i><span>{pct(r.replies.other[i], totals[1])}</span></div>
        </div>)}
      <small className="ar-note">私聊中，我有 {fmt(r.replies.self[0])} 次在一分钟内接话，对方有 {fmt(r.replies.other[0])} 次。左右两侧各以该方的接话总次数为分母，临界值计入后一档。</small>
    </div>,
    r.reunion && <div className="ar-pull"><b>相隔 {r.reunion.days} 天，下一句是</b>
      <p>{day(r.reunion.before.at)} — {day(r.reunion.after.at)}　/　{person(r.reunion.after.contactId)}</p>{excerpt(r.reunion.after, 88)}</div>)

  if (language.words.length || language.phrase || r.topics.length) add('language', '话题有季节，口头禅也有', 'LANGUAGE',
    language.words.length > 0 && <><p className="ar-lead">{language.phrase ? <>{language.scope === 'self' ? '我' : '双方'}有 {fmt(language.total)} 条消息单独说了「{language.phrase}」。</> : '下图按包含词语的消息条数排列。'}
      {language.edges[0] && '「' + language.edges[0].source + '」和「' + language.edges[0].target + '」在同一条消息里出现了 ' + fmt(language.edges[0].weight) + ' 次。'}</p>
      {caption((language.scope === 'self' ? '我常说的词' : '对话高频词') + '及包含它们的消息数')}
      <div className="ar-pair ar-words"><WordCloud data={language} />
        <div>{language.words.slice(0, 6).map(({ word, count }) => <div key={word} className="ar-word"><b>{word}</b><span>{fmt(count)} 条</span></div>)}</div>
      </div></>,
    language.signatures.length > 0 && <>{caption('有些话，几乎只在一个人面前说', true)}
      <table><thead><tr><th>关键词</th><th>好友</th><th>在这段私聊中</th><th>全部私聊</th><th>占比</th></tr></thead><tbody>
        {language.signatures.map(s => <tr key={s.contactId}><td><button className="ar-link" type="button" onClick={() => onEvidence(s.sample)}>{s.word}</button></td>
          <td>{person(s.contactId)}</td><td>{fmt(s.count)} 条</td><td>{fmt(s.total)} 条</td><td>{pct(s.count, s.total)}</td></tr>)}
      </tbody></table><small className="ar-note">{language.scope === 'self' ? '只计我发出的私聊。' : '统计双方私聊。'}同一词至少出现在两天、三条消息中，且至少四分之三集中在同一段私聊。</small></>,
    r.topics.length > 0 && <>{caption('话题在一年中的起伏')}<TopicMatrix topics={r.topics} />
      <small className="ar-note">按可读文本中的具体词语计数，一条消息可归入多个主题。每行右侧列出实际命中的高频说法。</small></>)

  if (invited) {
    const known = invited.total - (invited.categories.find(c => c.label === '未能判断')?.count ?? 0)
    const interests = invited.categories.filter(c => c.label !== '未能判断')
    const examples = invited.examples.slice(0, 3)
    examples.forEach(e => e.evidence.forEach(m => evidenceIds.add(m)))
    add('invites', '关于「' + invited.phrase + '」的语用学研究', 'INVITATIONS',
      <><p className="ar-lead">我向 {invited.people} 位好友发出了 {fmt(invited.total)} 次「{invited.phrase}」式的邀请。结合前后文，能看出其中 {fmt(known)} 次在约什么。{interests.length === 1 ? '能辨认的用途是' : '出现最多的是'}{interests[0].label}，共 {fmt(interests[0].count)} 次。</p>
        {caption('同一句邀请，有几种意思？')}<InvitationFlow invites={invited} />
        <div className="ar-outcomes"><b>对方怎么说</b>{invited.outcomes.map(o => <span key={o.label}>{o.label} <strong>{fmt(o.count)}</strong></span>)}</div>
        <small className="ar-note">查看同一私聊前 10 分钟、后 30 分钟各至多 4 条消息。用途和答复分开统计，口头答应不代表实际成行。</small></>,
      ...examples.map(e => <section className="ar-case" key={e.source.contactId + e.source.id}>
        <div className="ar-case-meta"><strong>{person(e.source.contactId)}</strong><time>{day(e.source.at)}</time><span>{e.category}　/　{e.outcome}</span></div>
        <div className="ar-lines">{e.evidence.map(m => excerpt(m))}</div>
      </section>))
  }

  if (plans.length) {
    const statuses = new Map<string, number>()
    const titles = new Set<string>()
    const distinctive = plans.filter(plan => {
      statuses.set(plan.status, (statuses.get(plan.status) ?? 0) + 1)
      if (titles.has(plan.title)) return false
      titles.add(plan.title)
      return true
    })
    const selected = distinctive.slice(0, 7)
    const journeys = selected.filter(p => p.evidence.length > 1).slice(0, 3)
    const traced = journeys.map(plan => {
      const path = plan.evidence.length > 4 ? [plan.proposed, ...plan.evidence.slice(-3)] : [...plan.evidence]
      if (plan.context) path.unshift(plan.context)
      path.forEach(m => evidenceIds.add(m))
      return <section className="ar-case" key={plan.id}><div className="ar-case-meta">
        <strong>{plan.title}</strong><span>{person(plan.contactId)}　·　{plan.status}</span><time>{plan.spanDays ? '前后相隔 ' + plan.spanDays + ' 天' : '同日'}</time>
      </div><div className="ar-trace">{path.map(m => <div key={m.at + m.id}><time>{day(m.at)}</time>{excerpt(m, 70)}</div>)}</div></section>
    })
    add('plans', '从「下次」到「那天」', 'FOLLOW-UP',
      <><p className="ar-lead">本期从私聊中识别出 {fmt(plans.length)} 条计划线索。{statuses.has('有成行记录') ? '其中 ' + statuses.get('有成行记录') + ' 条找到了成行的原话。' : '在本期记录里，还没有找到足以确认成行的后续消息。'}</p>
        <div className="ar-outcomes">{[...statuses].map(([label, n]) => <span key={label}>{label} <strong>{fmt(n)}</strong></span>)}</div>
        {caption('代表性约定及最近一次进展', true)}
        <table><thead><tr><th>首次提及</th><th>约定</th><th>好友</th><th>相关消息</th><th>最近进展</th></tr></thead><tbody>
          {selected.map(p => <tr key={p.id}><td>{day(p.proposed.at)}</td><td><button className="ar-link" type="button" onClick={() => onEvidence(p.proposed)}>{p.title}</button></td>
            <td>{person(p.contactId)}</td><td>{p.mentions} 条</td><td><b>{p.status}</b></td></tr>)}
        </tbody></table><small className="ar-note">从同一私聊中追踪相同地点或活动。表内每种活动选一例，未见后续只表示本期记录里没有找到下文。</small></>,
      ...traced)
  }

  if (nights.reprise) {
    evidenceIds.add(nights.reprise.next)
    if (nights.reprise.bridge) evidenceIds.add(nights.reprise.bridge)
  }
  if (nights.sessions || nights.goodnights) add('night', '晚安以后，还聊了些什么？', 'AFTER HOURS',
    <><p className="ar-lead">{nights.sessions ? '这一年有 ' + nights.nights + ' 个夜晚，留下了 ' + nights.sessions + ' 段有来有往的深夜私聊。' : ''}{lateText}</p>
      <div className="ar-night"><strong>23:00<em> — </em>04:59</strong><span>相隔超过一小时另起一段。跨零点仍算同一夜。<br />双方都说了有内容的话，才计入深夜交流。</span></div></>,
    nights.reprise && <div className="ar-pull">
      <b>说完晚安，{nights.reprise.minutes > 0 ? nights.reprise.minutes + ' 分钟后' : '不到一分钟'}又开口了</b>
      <p>{day(nights.reprise.signOff.at)}　/　{person(nights.reprise.signOff.contactId)}</p>
      {excerpt(nights.reprise.signOff)}{nights.reprise.bridge && excerpt(nights.reprise.bridge)}{excerpt(nights.reprise.next)}</div>,
    ...nights.cases.slice(0, 4).map(story))

  const memories = nights.moments.filter(s => !s.evidence.some(m => evidenceIds.has(m)))
    .slice(0, 5).sort((a, b) => a.from.localeCompare(b.from))
  add('memories', '一年里，值得多读一遍的几句话', 'FIELD NOTES', ...memories.map(story))

  const awards = [
    { title: '年度通讯对象', person: top, detail: top && fmt(top.total) + ' 条私聊消息' },
    { title: '最常出现的名字', person: steady, detail: steady && steady.activeDays + ' 个活跃日' },
    { title: '夜间通讯伙伴', person: night, detail: night && fmt(night.night) + ' 条夜间消息' },
  ].filter(item => item.person)
  const paragraphs = narrative?.summary.match(/[\s\S]{1,200}(?:[。！？]|$)|[\s\S]{1,200}/gu) ?? []
  add('conclusions', '年度观察与致谢', 'CLOSING NOTES',
    ...pairs(paragraphs, 2).map((pair, i) => <div key={i} className="ar-analysis">{i === 0 && <h3>研究摘要</h3>}<p>{pair.join('')}</p></div>),
    ...pairs(narrative?.findings ?? []).map((parts, i) => <ol className="ar-findings" key={i} start={2 * i + 1}>{parts.map((item, n) => <li key={n}>{item}</li>)}</ol>),
    awards.length > 0 && <div className="ar-awards">{awards.map((award, i) => <div key={award.title}><span>NO. {pad(i + 1)}　{award.title}</span>
      <strong>{contact(award.person!)}</strong><small>{award.detail}</small></div>)}</div>,
    <div className="ar-colophon">
      <div><h3>样本与方法</h3><p>{range}。统计包含私聊和群聊，专题取自 {fmt(r.directCount)} 条私聊消息。系统通知、纯媒体占位及重复记录未计入。{r.duplicates > 0 && '本期排除了 ' + fmt(r.duplicates) + ' 条重复记录。'}引用仅保留相关片段。</p>
        <h3>方法延伸阅读</h3><p className="ar-biblio">Schegloff, E. A. &amp; Sacks, H. (1973). Opening up Closings. <i>Semiotica, 8</i>(4), 289–327.</p></div>
      <div><h3>致谢</h3><p>谢谢这一年，出现在聊天框另一端的你们。{nights.afterGoodnight > 0 && '也谢谢那些说过晚安，又多聊了一会儿的夜晚。'}{invited && '还有那些听到一句「' + invited.phrase + '」，就知道我在约什么的人。'}</p>
        <p className="ar-signature">WeJourney　/　{year}</p></div>
    </div>)
  return chapters
}

