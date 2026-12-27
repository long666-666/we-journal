import { hasChatText } from './editorialMessages'
import type { Message } from './types'

export type AnnualPlan = {
  id: string
  contactId: string
  title: string
  status: '有成行记录' | '已改期' | '已取消' | '已约定' | '未见后续'
  proposed: Message
  context?: Message
  evidence: Message[]
  mentions: number
  spanDays: number
}

const DAY = 86_400_000
const MINUTE = 60_000
type Topic = { title: string; lifetime: number }
type Thread = { plan: AnnualPlan; last: number; position: number }

// Exact activities can be followed across days. Avoid matching a lone verb
// ("吃", "去", "回来") or treating every meal as part of a single plan.
const activities: [RegExp, string, number][] = [
  [/火锅|烧烤|烤肉|烤鱼|拉面|拌面|海鲜|自助餐|麻辣烫|小龙虾|早茶|煲仔饭|螺蛳粉/u, '吃', 28],
  [/羽毛球|乒乓球|篮球|网球|桌球|台球/u, '打', 14],
  [/演唱会|音乐节|话剧|电影|展览|球赛/u, '看', 45],
  [/图书馆|游乐园|动物园|博物馆|游泳馆|健身房|海洋馆/u, '去', 14],
  [/爬山|露营|徒步|骑行|游泳|跑步|健身|钓鱼|聚餐|野餐|滑雪|唱歌|逛街|看海|看日出|拍照|自习|聚会/u, '', 21],
  [/王者荣耀|王者|开黑|排位|五排|双排|打游戏/u, '', 2],
]
const occasion = /(?:今[晚天早儿年]|明[早晚天年儿]|后天|周末|周[一二三四五六日天]|星期[一二三四五六日天]|下周|这周|这次|下次|下回|改天|哪天|晚上|中午|下午|等会|一会儿?|回头|到时候|有空|放假|暑假|寒假|假期|五一|十一|国庆|跨年|元旦|春节|\d{1,2}[月号点日])/u
const shared = /一起|一块|咱(?:们|俩)|我俩|我们(?:俩)?|约你|我请你|你请我|请你吃|请你喝|陪[我你]|带[我你]|跟[我你]去|和[我你]去|组队/u
const invitation = /要不要|去不去|想不想|走不走|来不来|约不约|有没有空|有空吗|如何|怎么样|好不好|好吗|吗|不[呀啊]?[?。!]*$|吧[?。!]*$|\?/u
const notAProposal = /(?:吃(?:过|完|了)?(?:早|午|晚)?饭(?:了)?(?:没|了吗)|有没有吃|吃了没|你在|你自己|我自己|一个人去|我得去|我要去|我准备去|我想去|他[们俩]?去|她[们俩]?去|他们约|听说|昨天|上个月|上周|已经去|去过|我在|谢谢|下次一定[!。]*$)/u
const definiteNo = /取消了?|不去.{0,6}了|去不了|去不成|没去成|没去上|不约了|算了吧|不打了|不吃了|来不了|不来了|没成行|不看了/u
const moved = /改(?:成|到|在|为|天|日|期|下周)|再约|延期|推迟|推到|换(?:个)?时间|晚点再去|下次再|下周再/u
const acceptance = /^(?:好(?:的|呀|啊|嘞|哇|哒)?|行(?:啊|呀)?|可以(?:啊|呀)?|没问题|走(?:起|吧)?|成|就这么定了|约好了|说定了|不见不散|ok+|收到|我来|我去|算我一个|等我)(?:[,。!~]|$)|定好了|我订好票了|订了票|订好位置|就这么定|不见不散/iu
const hypothetical = /[?吗]|没(?:有)?(?:去|到|吃|看|打|玩|出发)|还没|如果|要是|希望|等(?:到|我)|等你|下次|明天|记得|到时候|准备|打算|快到|吃完.{0,10}(?:再|就|去)|(?:完|到了)(?:再|以后|就|记得|喊|叫|说|告诉)/u
const completed = /(?:谢谢|感谢).{0,8}请.{0,5}(?:吃|喝|看|玩)|(?:吃|看|打|爬|玩|逛|游|骑|聚)完(?:了|啦|咯|[!。~,]|$)|(?:吃|看|打|玩|去|逛)完.{1,8}(?:了|啦|咯|[!。~,]|$)|(?:终于|总算|我们|咱们|我俩|一起)(?:去|吃|看|打|玩)(?:到|上|了)|(?:昨天|刚才|刚刚|今晚|今天).{0,8}(?:真好吃|太好吃|很好吃|好好吃|真好玩|真好看)/u
const reaffirm = /^(?:今年|这次|下次|明年|明天|五一|暑假|寒假)(?:一定|真|咱们一起|一起)去[吧!。~]*$/u

function topicOf(text: string): Topic | undefined {
  // A named destination remains a better anchor than the generic word “旅行”.
  const destination = text.match(/(?:去|到达|到了|到|飞往|前往)([\p{Script=Han}]{2,6}?)(?=旅游|旅行|玩|逛逛|看海|一趟|一日游|几天|走走|了[!。~,]|了$|[吗吧呀啊啦][?。!~]*$|[?。!~,]|$)/u)?.[1]
    ?? text.match(/^(?:上次说的|咱们的|那个)?([\p{Script=Han}]{2,5}?)(?=(?:那家|那个|的)?(?:青旅|之旅|旅行|旅游|行程|的票|一日游)|(?:去不去|还去吗|还去不去))/u)?.[1]
  for (const [pattern, verb, lifetime] of activities) {
    const noun = text.match(pattern)?.[0]
    if (noun) return { title: noun === '王者' || noun === '王者荣耀' ? '打王者' : verb + noun, lifetime }
  }
  if (/吃(?:个|顿|点)?(?:早|午|晚)?饭|约饭|聚一聚/u.test(text)) return { title: '一起吃饭', lifetime: 5 }
  if (/打(?:个|会儿?|一会儿?)?球/u.test(text)) return { title: '打球', lifetime: 7 }
  if (/看展/u.test(text)) return { title: '看展览', lifetime: 45 }
  if (destination && !/^(?:个|一|下|看|找|问|吃|上|拿|买|做|取|带|睡|接|送|忙|搞|开|学习|打|玩|旅游|旅行|看看|哪里|哪儿|什么|回|学校|家里|公司|食堂|医院|宿舍|那边|这边|那里|这里|出发|上课|时候|一起|明天|周末|还是|不)|[你我他她它没要的让]|再去|回来|改期|取消|了吗|不了|了$/u.test(destination)) {
    return { title: '去' + destination, lifetime: 180 }
  }
  if (/旅游|旅行|青旅|出发日期/u.test(text)) return { title: '一起旅行', lifetime: 45 }
  return undefined
}

function proposed(text: string) {
  if (notAProposal.test(text) || /^(?:不用|不想|别|不去|不吃|没空|我不)/u.test(text)) return false
  if (shared.test(text)) return occasion.test(text) || invitation.test(text) || /请你|咱们去|一起去|一起吃|一块去|要不/u.test(text)
  if (!invitation.test(text) || /^你(?:还|要|想|准备|打算|自己|不是|今天|明天)/u.test(text)) return false
  return occasion.test(text) || /^(?:要不要|想不想|去不去|来不来|约不约|约饭|下楼|出去|去|吃|打|看|开黑|爬山|走)/u.test(text)
}

function progress(text: string, topic?: Topic): AnnualPlan['status'] | undefined {
  const arrived = topic?.title.startsWith('去') && ['到', '到了', '到达'].some(verb =>
    text.includes(verb + topic.title.slice(1)) && /^(?:(?:我|我们|我俩|咱们)?(?:已经|终于|总算|刚刚?|可算)?到)|(?:终于|总算)到/u.test(text))
  if (topic && !hypothetical.test(text) && (completed.test(text) || arrived)) return '有成行记录'
  if (moved.test(text) && !/下次再说|改天再说|要不要改|别改|没改/u.test(text)) return '已改期'
  if (!/[?吗]|别取消|不要取消/u.test(text) && definiteNo.test(text)) return '已取消'
  if ((acceptance.test(text) || /^等(?:天冷|放假)了去/u.test(text)) && !/[?吗]|不行|不去|没空|没买|没有|但是|还没/u.test(text)) return '已约定'
  return undefined
}

function dayOf(message: Message) {
  return Date.parse(message.at.slice(0, 10)) / DAY
}

function rank(plan: AnnualPlan) {
  const score = { 有成行记录: 14, 已改期: 10, 已取消: 8, 已约定: 6, 未见后续: 0 }
  return score[plan.status] + Math.min(plan.mentions, 3) + Math.min(3, Math.log2(1 + plan.spanDays))
}

/** Only private messages in the requested period should be passed in. Never
 * claim a plan failed just because the archive ends without another mention. */
export function analyzeAnnualPlans(messages: readonly Message[]): AnnualPlan[] {
  const byContact = new Map<string, Message[]>()
  for (const message of messages) {
    if (!hasChatText(message)) continue
    const list = byContact.get(message.contactId)
    if (list) list.push(message)
    else byContact.set(message.contactId, [message])
  }

  const results: AnnualPlan[] = []
  for (const [contactId, records] of byContact) {
    records.sort((a, b) => a.at < b.at ? -1 : a.at > b.at ? 1 : 0)
    const active = new Map<string, Thread>()
    const seen = new Set<string>()
    let recent: Thread | undefined
    let trip: Topic | undefined
    let anchor: { topic: Topic; time: number; position: number; message: Message } | undefined
    for (const [position, message] of records.entries()) {
      const key = [message.id, message.at, message.sender, message.text].join('\u0000')
      if (seen.has(key)) continue
      seen.add(key)
      const time = Date.parse(message.at + 'Z')
      if (!Number.isFinite(time)) continue
      const text = message.text.normalize('NFKC').replace(/https?:\/\/\S+/giu, '').replace(/\s+/gu, '')
      if (!text || text.length > 220) continue
      let topic = topicOf(text)
      let context: Message | undefined
      if (trip && (!topic || topic.title === '一起旅行') && text.includes(trip.title.slice(1))) topic = trip
      if (anchor && position - anchor.position <= 3 && time - anchor.time <= 10 * MINUTE) {
        if ((!topic && reaffirm.test(text)) || (topic?.title === '一起旅行' && anchor.topic.lifetime === 180)) {
          topic = anchor.topic
          context = anchor.message
        }
      }
      if (topic) anchor = { topic, position, time, message }
      const candidate = topic ? active.get(topic.title) : recent
      const direct = candidate && position - candidate.position === 1 && time - candidate.last <= 20 * MINUTE
      const thread = candidate && (topic ? dayOf(message) - dayOf(candidate.plan.proposed) <= topic.lifetime : direct) ? candidate : undefined
      const current = thread?.plan
      if (!topic && !direct) continue
      const stage = progress(text, topic)
      const offer = topic && (proposed(text) || reaffirm.test(text))
      if (!thread || !current) {
        if (!offer || !topic || stage === '已取消' || stage === '有成行记录') continue
        const plan: AnnualPlan = {
          id: JSON.stringify([contactId, message.id, message.at]), contactId, title: topic.title, context,
          status: '未见后续', proposed: message, evidence: [message], mentions: 1, spanDays: 0,
        }
        recent = { plan, last: time, position }
        active.set(topic.title, recent)
        if (topic.lifetime === 180) trip = topic
        results.push(plan)
        continue
      }
      const previous = current.evidence[current.evidence.length - 1]
      if (previous.text === message.text && previous.sender === message.sender && time - thread.last < 2 * MINUTE) continue
      if (current.evidence.some(item => item.text === message.text)) continue
      if ((!stage && !offer) || (stage === '已约定' && (!direct || previous.sender === message.sender))) continue
      // A bare "好" after postponement acknowledges the change, not a new date.
      if (stage && !(stage === '已约定' && current.status === '已改期')) current.status = stage
      current.evidence.push(message)
      current.mentions++
      current.spanDays = dayOf(message) - dayOf(current.proposed)
      thread.last = time
      thread.position = position
      recent = thread
      if (stage === '有成行记录' || stage === '已取消') {
        active.delete(current.title)
        recent = undefined
      }
    }
  }
  return results.sort((a, b) => rank(b) - rank(a) || b.proposed.at.localeCompare(a.proposed.at) || a.id.localeCompare(b.id))
}
