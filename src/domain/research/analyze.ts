import { isEditorialMessage, isSystemMessage } from '../editorialMessages'
import type { Message } from '../types'
import type { ResearchChart, ResearchEvidence, ResearchResult, ResearchSkill, SemanticEvent } from './types'

type Side = Message['sender']
type Row = Message & { time: number; day: string; clean: string; informative: boolean; excluded: boolean; event?: SemanticEvent }
const minute = 60_000
const dayMs = minute * 1440
const sides: Side[] = ['self', 'other']
const actor = { self: '我', other: '对方' }
const opposite = (side: Side) => side === 'self' ? 'other' : 'self'
const percentage = (count: number, base: number) => base ? Number((100 * count / base).toFixed(1)) + '%' : '—'
const normalize = (text: string) => text.normalize('NFKC').toLowerCase().replace(/https?:\/\/\S+/giu, '').trim()
const days = (rows: Row[]) => new Set(rows.map(row => row.day)).size
const onePerSide = (rows: Row[], side: Side) => rows.filter(row => row.sender === side).length

// Do not splice model-generated prose into a citation. Only the archive owns the
// sender, timestamp and text. Conflicting annotations cannot create two events.
function prepare(skill: ResearchSkill, messages: readonly Message[], events?: SemanticEvent[]): Row[] {
  const decisions = new Map<string, SemanticEvent>()
  for (const event of events ?? []) {
    const previous = decisions.get(event.id)
    decisions.set(event.id, previous && (previous.stance !== event.stance || previous.label !== event.label)
      ? { ...event, stance: 'unclear' } : event)
  }
  const exclusions = skill.exclusions.map(normalize).filter(Boolean)
  const seen = new Set<string>()
  const rows: Row[] = []
  for (const message of messages) {
    if (seen.has(message.id) || isSystemMessage(message)) continue
    const time = Date.parse(message.at + 'Z')
    if (!Number.isFinite(time)) continue
    seen.add(message.id)
    const clean = normalize(message.text)
    const event = decisions.get(message.id)
    // In a reviewed run, nearby context can explain an event but cannot
    // become a second positive observation through the local fallback rules.
    const excluded = exclusions.some(term => clean.includes(term)) || (events !== undefined && event?.stance !== 'support')
    rows.push({ ...message, time, day: message.at.slice(0, 10), clean, event, excluded, informative: isEditorialMessage(message) })
  }
  return rows.sort((a, b) => a.time - b.time)
}

function evidence(examples: [Row | undefined, string][]): ResearchEvidence[] {
  const found = new Map<string, ResearchEvidence>()
  for (const [row, label] of examples) {
    if (!row || found.has(row.id)) continue
    const { id, sender, at, text } = row
    found.set(id, { id, sender, at, text, label })
    if (found.size === 6) break
  }
  return [...found.values()].sort((a, b) => a.at.localeCompare(b.at))
}

// Bin by a continuous calendar, including empty months. Long ranges use adjacent
// periods without discarding older activity or displaying hundreds of tick labels.
function trend(rows: Row[], groups: [string, Row[]][], title: string, caption: string, unit: string): ResearchChart {
  const month = (r: Row) => Number(r.day.slice(0, 4)) * 12 + Number(r.day.slice(5, 7)) - 1
  const day = (r: Row) => Math.floor(r.time / dayMs)
  const first = rows[0], last = rows[rows.length - 1]
  const daily = first && day(last) - day(first) < 12
  const key = daily ? day : month
  const left = first ? key(first) : 0
  const span = first ? key(last) - left + 1 : 0
  const step = Math.max(1, Math.ceil(span / 12))
  const labels = Array.from({ length: Math.ceil(span / step) }, (_, i) => {
    const tick = left + i * step
    return daily ? new Date(tick * dayMs).toISOString().slice(5, 10).replace('-', '/')
      : String(Math.floor(tick / 12)).slice(-2) + '.' + String(tick % 12 + 1).padStart(2, '0')
  })
  const series = groups.map(([name, hits]) => {
    const values = labels.map(() => 0)
    for (const hit of hits) values[Math.floor((key(hit) - left) / step)]++
    return { name, values }
  })
  const interval = daily ? '按日统计。' : step === 1 ? '按月统计。' : '每 ' + step + ' 个月合并，横轴标注首月。'
  return { type: labels.length > 1 ? 'line' : 'bar', title, caption: caption + interval, unit, labels, series }
}

function bySide(hits: Row[]): [string, Row[]][] {
  return sides.map(side => [actor[side], hits.filter(row => row.sender === side)])
}

const indirect = /(?:转发|引用|台词|歌词|开玩笑|假如|假设|如果|要是|除非|骗你的|[“”「」"]|(?:他|她|别人|朋友|同事|老师|室友|舍友)(?:跟我|对我|和我)?(?:说|发|问|喊|答应|承诺))/
const badClosing = /(?:[?？]|为什么|没说|别说|不说|(?:发|说|道)(?:了|过)?(?:个|句)?晚安|晚安(?:是什么|怎么|的意思|这两个字|短信|文案|曲))/
const defaultClosing = /(?:晚安+|早(?:点|些)睡(?:觉)?|我?先睡(?:觉)?了|好梦|睡啦|good\s*night)(?:[哦呀啊啦了嘛吧呢哟哈～~!.,，。\s\p{S}]|\[[^\]]{1,12}\]){0,20}$/u
function isClosing(row: Row, extra: string[]) {
  if (row.excluded || !row.informative) return false
  if (row.event) return true
  if (indirect.test(row.clean) || badClosing.test(row.clean)) return false
  return defaultClosing.test(row.clean) || extra.some(term => row.clean.replace(/[\s\p{P}\p{S}]+$/gu, '').endsWith(term))
}

type Night = { first: Row; reply: Row; follow: Row[]; seconds: number; duration: number }
function goodnight(skill: ResearchSkill, rows: Row[]): ResearchResult {
  const extra = skill.keywords.map(normalize).filter(Boolean)
  const nights = new Set<number>()
  const pairs: Night[] = []
  const gap = skill.gapMinutes * minute
  let day = -Infinity, previous = -Infinity
  let opening: Row | undefined, pair: Night | undefined
  let counted = false, farewells = 0
  for (const row of rows) {
    const key = Math.floor((row.time - dayMs / 2) / dayMs)
    if (key !== day || row.time - previous >= gap) {
      if (key !== day) counted = false
      opening = pair = undefined
    }
    previous = row.time
    day = key
    if (isClosing(row, extra)) {
      farewells++
      nights.add(key)
      if (counted) continue
      if (opening && opening.sender !== row.sender) {
        pair = { first: opening, reply: row, follow: [], seconds: (row.time - opening.time) / 1000, duration: 0 }
        pairs.push(pair)
        counted = true
      } else opening ??= row
    } else if (pair && row.informative) {
      pair.follow.push(row)
      pair.duration = (row.time - pair.reply.time) / minute
    }
  }
  const resumed = pairs.filter(p => p.follow.some(row => row.sender !== p.follow[0].sender))
  const longest = resumed.reduce<Night | undefined>((best, p) => !best || p.duration > best.duration ? p : best, undefined)
  const elapsed = longest ? Number(longest.duration.toFixed(1)) : 0
  const bins = [0, 0, 0, 0]
  for (const { seconds } of pairs) bins[seconds === 0 ? 0 : seconds < 10 ? 1 : seconds < 60 ? 2 : 3]++
  const starts = (side: Side) => pairs.filter(p => p.first.sender === side && p.seconds > 0).length
  const returns = (side: Side) => resumed.filter(p => p.follow[0].sender === side).length
  const close = pairs.length
  const found = longest ?? pairs[0]
  const fastest = pairs.reduce<Night | undefined>((best,p) => !best || p.seconds < best.seconds ? p : best, undefined)
  const nearest = fastest && fastest.seconds > 0
    ? '隔得最近的那次，两句之间只差 ' + fastest.seconds + ' 秒。'
    : bins[0] ? '还有 ' + bins[0] + ' 晚，两条消息落在同一秒。只凭时间戳，分不出谁等到了谁。' : ''
  const continued = longest && longest.follow.at(-1)!
  const clock = (row: Row) => row.at.slice(11, 16)
  return {
    title: '晚安以后，我们又聊了多久？',
    abstract: '一共找到 ' + farewells + ' 句睡前告别，分布在 ' + nights.size + ' 个夜晚。其中 ' + close + ' 晚互相道过晚安，' + resumed.length + ' 晚又有了来回。',
    metrics: [
      { label: '互道晚安', value: close + ' 晚' },
      { label: '相隔不到一分钟', value: (close - bins[3]) + ' 晚' },
      { label: '晚安后又聊起来', value: percentage(resumed.length, close), detail: resumed.length + ' / ' + close + ' 晚' },
      { label: '最长续聊', value: longest ? elapsed + ' 分钟' : '—' },
    ],
    sections: [
      { heading: '谁先说了晚安', paragraphs: [close
        ? '把互道晚安的夜晚单独挑出来，有 ' + starts('self') + ' 晚是我先开口，' + starts('other') + ' 晚是你先说。' + nearest
          + (close > 1 ? '如果把一分钟当作界线，有 ' + (close - bins[3]) + ' 晚，我们在这之前就已经把晚安说完了。' : '')
        : '这段记录里没找到前后呼应的两句告别。单独一句也算告别，但无法据此计算两人的时间差。'] },
      { heading: '真正放下手机之前', paragraphs: [longest && continued
        ? '最长的那一回，' + clock(longest.reply) + ' 就说完了晚安。到了 ' + clock(longest.follow[0]) + '，'
          + (longest.follow[0].sender === 'self' ? '我' : '你') + '又开了口。我们一来一回，还发了 ' + longest.follow.length + ' 条消息。'
          + '等到这轮对话的最后一句，已经是' + (continued.day !== longest.reply.day ? '第二天的 ' : ' ') + clock(continued)
          + '。从晚安算起，又过去了 ' + elapsed + ' 分钟。'
        : '没有发现双方都在告别后继续发出实质消息的夜晚。一个表情、一句简单应答或单方面的补充，单独留在记录里。'] },
    ],
    charts: [
      { type: skill.chart, title: '两句晚安，隔了多久', labels: ['同一秒', '1–9 秒', '10–59 秒', '≥1 分钟'], series: [{ name: '互道晚安', values: bins }], unit: '晚', caption: '每晚只取首次互道晚安。四组互不重叠，合计 ' + close + ' 晚。' },
      trend(rows, [['互道晚安', pairs.map(p => p.first)], ['继续聊', resumed.map(p => p.first)]], '告别以后的对话', '按第一句告别的发送日期归入各期。', '晚'),
    ],
    table: { title: '告别与重启', headers: ['观察项目', '我', '对方'], rows: [
      ['先说晚安（不含同时）', String(starts('self')), String(starts('other'))],
      ['后说晚安（不含同时）', String(starts('other')), String(starts('self'))],
      ['续聊时先开口', String(returns('self')), String(returns('other'))],
      ['续聊消息数', ...sides.map(side => String(resumed.reduce((n, p) => n + onePerSide(p.follow, side), 0)))],
    ] },
    evidence: evidence([[found?.first, found?.seconds === 0 ? '同秒道晚安' : '先说晚安'], [found?.reply, found?.seconds === 0 ? '同秒道晚安' : '回应告别'], [longest?.follow[0], '重新开口'],
      [longest?.follow.at(-1), '这一轮的最后一句'], [pairs.at(-1)?.first, '晚安'], [pairs.at(-1)?.reply, '互道晚安']]),
    method: '按中午十二点分夜。静默满 ' + skill.gapMinutes + ' 分钟结束一轮。每晚取首对同轮告别，之后双方都发出实质消息才算续聊。时长从第二次告别算到最后一条实质消息。',
    limitations: '文字告别只能反映聊天记录。跨选区的消息可能缺失，无法据此判断实际入睡时间。',
    conclusion: resumed.length ? '我们有 ' + resumed.length + ' 次说完了晚安，却还没有说完那天的事。' : '有些告别就停在最后一条消息。那以后发生了什么，记录里没有写。',
    references: [],
  }
}

const dimensions = ['自愿交往', '个人重视', '投入维系', '理解回应']
const care = /你(?:最近|今天|现在|这两天|身体|那边|感觉).{0,9}(?:还好|好点|好些|怎样|怎么样)|(?:你(?:的|说过|上次说)|上次你).{0,14}(?:面试|比赛|考试|感冒|生日|复试|手术|怎么样|喜欢|还记得)|(?:记得|没忘|惦记|担心)你|到家(?:了)?吗|到(?:家|了)给我说/
const effort = /(?:我(?:来|去|可以|能|会|刚|顺路)?(?:帮你|陪你|替你|接你|请你|给你|带你|来接)|给你(?:带|买|留|订|捎|做|占|寄|找|准备)|等你一起|我来(?:处理|解决|付|安排)|帮你(?:买|拿|带|找|问|改))/
const comfort = /我(?:在听|理解|能理解|懂你|陪着你)|(?:你|慢慢|继续)说(?:吧|啊|呀|。|$)|(?:别|不要)(?:难过|着急|急|怕|担心)|辛苦了|没关系|抱抱|换我也|没事的|不是你的错/
const invite = /(?:一起|要不要|有空|下楼|出来).{0,10}(?:吃|去|看|喝|打球|玩|走|散步|跑步|聊)|想(?:你|找你聊)|(?:去|想).{0,7}吗[?？]?$/u

function affinity(skill: ResearchSkill, rows: Row[]): ResearchResult {
  // One observation per speaker × day × dimension. Sending a thought in ten
  // short messages must not earn ten times the credit of a single message.
  const daily = { self: dimensions.map(() => new Map<string, Row>()), other: dimensions.map(() => new Map<string, Row>()) }
  const usable = rows.filter(row => row.informative)
  const n = days(usable)
  let last: Row | undefined
  for (const row of rows) {
    const before = last
    last = row
    if (row.excluded || !row.informative) continue
    const values = daily[row.sender]
    const add = (index: number) => {
      if (index >= 0 && !values[index].has(row.day)) values[index].set(row.day, row)
    }
    if (row.event) {
      add(dimensions.indexOf(row.event.label))
      continue
    }
    if (indirect.test(row.clean) || /(?:不想|不打算|不会|不能|没(?:有)?|不)(?:再|来)?(?:陪|帮|替|请|给|接|理解|关心)你/.test(row.clean)) continue
    const newRound = !before || row.time - before.time >= skill.gapMinutes * minute
    if (!newRound && before?.sender !== row.sender && comfort.test(row.clean)) add(3)
    else if (effort.test(row.clean)) add(2)
    else if (care.test(row.clean)) add(1)
    else if (newRound || invite.test(row.clean)) add(0)
  }
  const values = (side: Side) => daily[side].map(day => day.size)
  const total = (side: Side) => values(side).reduce((a, b) => a + b, 0)
  const score = (side: Side) => n ? Number((total(side) * 100 / (4 * n)).toFixed(1)) + ' 分' : '—'
  const distinct = (side: Side) => [...new Map(daily[side].flatMap(group => [...group])).values()]
  const samples = dimensions.flatMap((name, i) => sides.map(side =>
    [daily[side][i].values().next().value as Row | undefined, name] as [Row | undefined, string]))
  return {
    title: '谁先开口，谁把话接了下去',
    abstract: '在有实质文字交流的 ' + n + ' 天里，我们分别数了发起交流、留心近况、主动帮忙和接住情绪的日子。两个方向独立记录，哪一方说了这句话，就记在哪一方名下。',
    metrics: [
      { label: '我的互动指数', value: score('self'), detail: '四维等权 · 最高 100 分' },
      { label: '对方的互动指数', value: score('other'), detail: '四维等权 · 最高 100 分' },
      { label: '我有行为线索', value: distinct('self').length + ' 天' },
      { label: '对方有行为线索', value: distinct('other').length + ' 天' },
    ],
    sections: [
      { heading: '谁想起了另一边的人', paragraphs: ['我有 ' + values('self')[0] + ' 天主动联系或发出邀约，对方有 ' + values('other')[0] + ' 天。'
        + '再看问起近况、记得对方在意的事，这两个数分别是 ' + values('self')[1] + ' 天和 ' + values('other')[1] + ' 天。'] },
      { heading: '在下一句话里', paragraphs: ['主动说要帮忙的日子，我有 ' + values('self')[2] + ' 天，对方有 ' + values('other')[2] + ' 天。'
        + '有时候，能做的只是让另一个人接着说。这类倾听和安慰，我有 ' + values('self')[3] + ' 天，对方有 ' + values('other')[3] + ' 天。'] },
    ],
    charts: [
      { type: skill.chart, title: '同一段关系，两个方向', labels: dimensions, unit: '天', series: sides.map(side => ({ name: actor[side], values: values(side) })), caption: '每种行为每天最多记一次。同一天可以出现多种行为。' },
      trend(rows, sides.map(side => [actor[side], distinct(side)]), '有互动线索的日子', '四个维度按人、按天合并去重。', '天'),
    ],
    table: { title: '可见行为的双向记录', headers: ['维度', '我 · 天数', '对方 · 天数'],
      rows: dimensions.map((name, i) => [name, String(values('self')[i]), String(values('other')[i])]) },
    evidence: evidence([...samples.slice(2), ...samples.slice(0, 2)]),
    method: '每人四维出现天数之和 ÷（有实质文字的天数 × 4）× 100。规则模式以静默满 ' + skill.gapMinutes + ' 分钟后的开场或邀约、关怀、帮忙和同轮安慰表达为线索。语义复核时每条标注取最明确的一项。',
    limitations: '指数只衡量这些表达在观察期内出现的频率，不能换算成喜欢的概率。语气、日程和线下相处都可能改变读数。它不修改手动记录的好感度。',
    conclusion: n ? '从这些日子里挑一天，点开当时的聊天。那些顺口问起的近况、答应过的小事，都值得放回前后几句话里读。' : '这里没有足够的实质文字，可以换一段有对话的时间再观察。',
    references: [],
  }
}

type PromiseEvent = { offer: Row; paid?: Row; meal?: string }
const mealWord = /(?:火锅|烧烤|烤肉|奶茶|咖啡|夜宵|宵夜|早餐|早饭|午餐|午饭|晚餐|晚饭|拉面|披萨|海鲜|炸鸡|烤鱼|吃面|麻辣烫)/
const offerPattern = /(?:我(?:来|会|再|要|一定|负责|打算|决定|可以|包)?请(?:你|客|大家|吃|喝|[!，。,.\s]|$)|(?:下次|明天|改天|今晚|这次|今天|回头|一定|周末|等我发工资)(?:一定|再|我)?请(?:你|客|吃|喝)|^请你(?:吃|喝)|我(?:来)?(?:买单|结[账帐]|付(?:款|钱|饭钱)?(?:吧|啦|[!，。,.\s]|$))|(?:这|下|那)(?:一)?顿(?:饭)?(?:我来|算我的)|^算我的)/
const paidBySpeaker = /(?:我(?:都|刚刚?|已经|刚才|终于|上次|昨天|今天|晚上|早就|之前|也)?(?:买(?:完|了)单|买单了|付(?:完|好|过|了)(?:款|钱|饭钱)?|付(?:款|钱)了|结(?:了|完|过)[账帐]|结[账帐]了|请了你(?:吃|喝)|请你(?:吃|喝)(?:了|过))|(?:这|那)顿.{0,5}我(?:买的单|付的|请的|结的[账帐]))/
const paidByListener = /(?:(?:谢(?:谢|啦)|多谢|感谢|辛苦)(?:你|老板|哥|姐)?(?:今晚|今天|昨天|昨晚|这次|这顿|刚才)?(?:你)?(?:请(?:客|我|吃|喝|的)|买单|破费|付钱)|(?:你|让你).{0,5}(?:破费了|请我(?:吃|喝)了|买的单|付的饭钱))/
const skipMeal = /(?:[?？]|没请|没(?:有)?(?:买单|付|兑现|请)|不会请|别请|不请|空气|下次一定[。!！]*$|中奖|中(?:了)?五百万|开个玩笑|逗你|吹牛|画饼|算了|不算|不认账|还没|取消|反悔|不用(?:请|你付)|请你(?:吃屎|吃土|吃瓜|吃拳头|吃耳光))/

function dinner(skill: ResearchSkill, rows: Row[]): ResearchResult {
  const offers: PromiseEvent[] = []
  const pending: Record<Side, PromiseEvent[]> = { self: [], other: [] }
  let repeated = 0, unmatched = 0
  for (const row of rows) {
    if (row.excluded || !row.informative) continue
    const text = row.clean
    if (!row.event && (indirect.test(text) || skipMeal.test(text))) continue
    const meal = mealWord.exec(text)?.[0]
    const thanks = paidByListener.test(text)
    const receipt = row.event ? row.event.label === '兑现' : thanks || paidBySpeaker.test(text)
    if (receipt) {
      const side = thanks || /(?:你请|你(?:买单|付)|谢谢|多谢|感谢|破费)/.test(text) ? opposite(row.sender) : row.sender
      const pool = pending[side]
      // If the chat does not uniquely identify a still-open promise, keep
      // the receipt separate. Do not manufacture a one-to-one pairing.
      const match = meal ? pool.filter(item => item.meal === meal) : pool
      const candidate = match.length === 1 ? match[0] : !match.length && pool.length === 1 && !pool[0].meal ? pool[0] : undefined
      if (!candidate) { unmatched++; continue }
      candidate.paid = row
      pool.splice(pool.indexOf(candidate), 1)
    } else if (row.event ? row.event.label === '承诺' : offerPattern.test(text)) {
      const pool = pending[row.sender]
      const recent = pool.at(-1)
      if (recent && row.time - recent.offer.time < skill.gapMinutes * minute &&
        (!meal || !recent.meal || recent.meal === meal)) {
        recent.meal ??= meal
        repeated++
        continue
      }
      const event = { offer: row, meal }
      pool.push(event)
      offers.push(event)
    }
  }
  const paid = offers.filter(p => p.paid)
  const open = offers.filter(p => !p.paid)
  const duration = paid.length ? Number((paid.reduce((n, e) => n + (e.paid!.time - e.offer.time), 0) / paid.length / dayMs).toFixed(1)) : null
  const counts = (events: PromiseEvent[], side: Side) => events.filter(e => e.offer.sender === side).length
  const labels = ['请客承诺', '有兑现线索', '待确认']
  const values = (side: Side) => [offers, paid, open].map(group => counts(group, side))
  const examples = paid.slice(0, 2).flatMap(item => [[item.offer, '请客承诺'], [item.paid, '后续付款线索']] as [Row | undefined, string][])
  return {
    title: '说好请的那顿饭，后来呢？',
    abstract: '逐条核对了 ' + offers.length + ' 次请客承诺。其中 ' + paid.length + ' 次能在后文找到可配对的付款或致谢记录，另有 ' + open.length + ' 次暂时没有足够证据。',
    metrics: [
      { label: '请客承诺', value: offers.length + ' 次' },
      { label: '有兑现线索', value: paid.length + ' 次', detail: percentage(paid.length, offers.length) },
      { label: '待确认', value: open.length + ' 次' },
      { label: '平均间隔', value: duration === null ? '—' : duration + ' 天', detail: '从承诺到后续线索' },
    ],
    sections: [
      { heading: '这顿算谁的', paragraphs: ['说起请客，我提过 ' + counts(offers, 'self') + ' 次，对方提过 ' + counts(offers, 'other') + ' 次。'
        + (repeated ? '同一次商量里反复抢着买单的说法，合并了 ' + repeated + ' 条。' : '同一顿饭短时间内提上好几遍，也只计一回。')] },
      { heading: '等到一句谢谢', paragraphs: [paid.length
        ? '能对上前后文的 ' + paid.length + ' 顿饭里，从开口说要请客到聊天里再次留下痕迹，平均过了 ' + duration + ' 天。我们数的是消息之间的距离。'
        : '有时候，饭吃完了，聊天也就停了。这段记录里，暂时没能把承诺和付款线索一一对应。'] },
    ],
    charts: [
      { type: skill.chart === 'line' ? 'paired' : skill.chart, title: '这顿饭的两种后续', labels, series: sides.map(side => ({ name: actor[side], values: values(side) })), unit: '次', caption: '饭局归到提出请客的一方。后两组相加等于第一组。' },
      trend(rows, [['提出承诺', offers.map(e => e.offer)], ['兑现线索', paid.map(e => e.paid!)]], '从答应到买单', '承诺和已配对的后续按各自发送时间统计。', '次'),
    ],
    table: { title: '请客记录核对表', headers: ['观察项目', '我', '对方'], rows: [
      ...labels.map((label, i) => [label, ...sides.map(side => String(values(side)[i]))]),
      ['找到线索的比例', ...sides.map(side => percentage(counts(paid, side), counts(offers, side)))],
    ] },
    evidence: evidence([...examples, ...open.map(item => [item.offer, '待确认'] as [Row, string])]),
    method: '同一人在 ' + skill.gapMinutes + ' 分钟内重复提出同类饭局合并。按请客人和餐食词匹配后续付款或致谢，只有候选唯一才配对。另有 ' + unmatched + ' 条后续无法配对。',
    limitations: '仅依据文字匹配。一次付款可能涉及其他消费，选区之外或线下发生的事也不会写在这里。待确认不能算作欠账。',
    conclusion: open.length ? '这张表还留着 ' + open.length + ' 个问号。下次碰面，可以顺便聊聊那几顿饭。' : '饭局有时只在聊天里留下两行字。把前后两句放在一起，才知道它们可能说的是同一顿饭。',
    references: [],
  }
}

function topic(skill: ResearchSkill, rows: Row[], semantic: boolean): ResearchResult {
  const keywords = skill.keywords.map(normalize).filter(Boolean)
  const hits: Row[] = [], starts: Row[] = [], repeats: Row[] = []
  const buckets = { self: [0,0,0,0], other: [0,0,0,0] }
  let active = false, previous = -Infinity, rejected = 0, uncertain = 0
  for (const row of rows) {
    if (row.time - previous >= skill.gapMinutes * minute) active = false
    previous = row.time
    if (row.event?.stance === 'counter') rejected++
    if (row.event?.stance === 'unclear') uncertain++
    if (row.excluded || !row.informative) continue
    if (semantic ? row.event?.stance !== 'support' : !keywords.some(word => row.clean.includes(word))) continue
    hits.push(row)
    if (!active) starts.push(row)
    else repeats.push(row)
    active = true
    buckets[row.sender][Math.floor(Number(row.at.slice(11, 13)) / 6)]++
  }
  const count = hits.length
  const self = onePerSide(hits, 'self'), other = count - self
  const perSide = (side: Side) => hits.filter(row => row.sender === side)
  const sample = [starts[0], ...sides.map(side => hits.find(row => row.sender === side)), ...[.25, .5, .75, 1].map(p => hits[Math.floor((count - 1) * p)])]
  const label = semantic ? '语境支持' : '文字命中'
  return {
    title: skill.name,
    abstract: '在 ' + days(rows) + ' 个有消息的日子里，' + days(hits) + ' 天留下了相关文字。' + (semantic
      ? '语境复核保留了 ' + count + ' 条，排除了 ' + rejected + ' 条，另有 ' + uncertain + ' 条无法确认。'
      : '按字面检索，共有 ' + count + ' 条候选消息。同一句中重复出现的词只记一次。'),
    metrics: [
      { label: label, value: count + ' 条' },
      { label: '涉及天数', value: days(hits) + ' 天' },
      { label: '涉及会话', value: starts.length + ' 轮' },
      { label: '我发出的占比', value: percentage(self, count), detail: self + ' / ' + count + ' 条' },
    ],
    sections: [
      { heading: '话题从谁这里开始', paragraphs: [count
        ? '在包含这个话题的 ' + starts.length + ' 轮对话里，我先提到它的有 ' + onePerSide(starts, 'self') + ' 轮，对方先提到它的有 ' + onePerSide(starts, 'other') + ' 轮。同一轮里反复提起，开头只算一次。'
        : '这次没找到符合条件的消息。换个时间段，或把平常会用的简称、口头禅补进检索词，再看一次。'] },
      { heading: '把同一轮里的话放在一起', paragraphs: ['我一共发了 ' + self + ' 条相关消息，对方发了 ' + other + ' 条。'
        + (repeats.length ? '如果只留下每轮里第一次提到它的那句，还会有 ' + repeats.length + ' 条留在后文里。' : '这段记录里，看不出同一轮里有反复提起的情况。')] },
    ],
    charts: [
      { type: skill.chart === 'line' ? 'bar' : skill.chart, title: '话题常出现在哪个时段', labels: ['0–5 时', '6–11 时', '12–17 时', '18–23 时'], series: sides.map(side => ({ name: actor[side], values: buckets[side] })), unit: '条', caption: '按消息发出的本地时刻分组，每条消息只进入一个时段。' },
      trend(rows, bySide(hits), '沿时间看双方的提及次数', '同一句里出现多个检索词，只计一条。', '条'),
    ],
    table: { title: '各自提及的频率', headers: ['统计项目', '我', '对方'], rows: [
      ['相关消息', String(self), String(other)],
      ['涉及天数', ...sides.map(side => String(days(perSide(side))))],
      ['本轮先提到', ...sides.map(side => String(onePerSide(starts, side)))],
      ['同轮再次提到', ...sides.map(side => String(onePerSide(repeats, side)))],
    ] },
    evidence: evidence(sample.map(row => [row, label])),
    method: '按关键词召回，剔除排除词与系统消息。' + (semantic ? '只保留语境复核支持的原文。' : '按字面匹配，不推断语义。')
      + '两条消息间隔达到 ' + skill.gapMinutes + ' 分钟就另起一轮，每轮取第一条匹配消息判断谁先提及。',
    limitations: '话题可能藏在图片、语音或没被列出的别称里。一次命中不能代表赞同、一件独立事件或个人身份，也不能据此推测当前状况。',
    conclusion: count ? '把出现过的日子连起来，就能找到这段对话的几个入口。再回到原话里看，能读到计数以外的前因后果。' : '没有命中，说明当前检索方法没找到材料。这仍然是一个开放的问题。',
    references: [],
  }
}

/** Inputs have already been scoped to one conversation and the selected range. */
export function analyzeResearch(skill: ResearchSkill, messages: readonly Message[], events?: SemanticEvent[]): ResearchResult {
  const rows = prepare(skill, messages, events)
  switch (skill.kind) {
    case 'goodnight': return goodnight(skill, rows)
    case 'affinity': return affinity(skill, rows)
    case 'dinner': return dinner(skill, rows)
    case 'topic': return topic(skill, rows, events !== undefined)
  }
}
