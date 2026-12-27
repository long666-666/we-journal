import type { Archive, Contact, Message } from './types'
import { publicAsset } from './publicAsset'

// All people and messages in this fixture are fictional. Every displayed count
// can be derived from these records, including the days in the activity calendar.
const contacts: Contact[] = [
  { id: 'ayuan', name: '阿远', kind: 'private', affinity: 86, avatar: publicAsset('/art/ayuan.webp'), portrait: publicAsset('/art/portrait.webp') },
  { id: 'xiaoman', name: '小满', kind: 'private' },
  { id: 'linzhou', name: '林舟', kind: 'private' },
  { id: 'aning', name: '阿宁', kind: 'private' },
  { id: 'dorm', name: '宿舍闲聊', kind: 'group' },
]

type SceneLine = [at: string, sender: Message['sender'], text: string, id?: string]
const messages: Message[] = []

function scene(contactId: string, date: string, lines: SceneLine[]) {
  for (const [time, sender, text, id] of lines) {
    messages.push({
      id: id ?? `${contactId}-${date}-${time}`,
      contactId, sender, text, at: `${date}T${time}${time.length === 5 ? ':00' : ''}`,
    })
  }
}

scene('ayuan', '2025-03-12', [
  ['21:08', 'other', '五一去青岛？我收藏了个青旅。', 'ayuan-20250312'],
  ['21:09', 'self', '有照片吗？订了没？'],
  ['21:11', 'other', '推开窗就能看见海。先收藏，等五一。'],
])
scene('ayuan', '2025-04-28', [
  ['19:40', 'other', '上次那家青旅还有床位。'],
  ['19:42', 'self', '你先别看青旅了，你看看票。', 'ayuan-20250428'],
  ['19:44', 'other', '候补呢。先说晚饭，吃啥？'],
])
scene('ayuan', '2026-03-16', [
  ['22:12', 'other', '青岛那个青旅还在我的收藏里。'],
  ['22:13', 'self', '你还记得啊。'],
  ['22:14', 'other', '今年真去。', 'ayuan-20260316'],
  ['22:15', 'self', '你把去年那个攻略发我，别重新做了。'],
  ['22:16', 'other', '行，等我翻一下。'],
])
scene('ayuan', '2026-04-09', [
  ['20:03', 'other', '找到了！文件名叫「青岛_最终版」。', 'ayuan-20260409'],
  ['20:05', 'self', '青旅还是那家，出发日期改成暑假啦。'],
])
scene('ayuan', '2026-07-18', [
  ['16:12', 'self', '这两班车我都看过了，可我周六临时要补课。', 'ayuan-20260718'],
  ['16:14', 'other', '我周六也走不开，先别付款。'],
])
scene('ayuan', '2026-07-21', [
  ['01:17', 'other', '睡没？', 'ayuan-20260721'],
  ['01:18', 'self', '没，你说。'],
  ['01:20', 'other', '报名表填到一半，我突然不想考研了。'],
  ['01:22', 'self', '要是没人问你以后干什么，你还想考吗？'],
  ['01:24', 'other', '不知道。你呢？'],
  ['01:27', 'self', '我也不知道。'],
  ['01:31', 'other', '明早第一节是不是高数？'],
  ['01:32', 'self', '是。谁先醒谁打电话吧。'],
])
scene('ayuan', '2026-09-12', [
  ['18:02', 'other', '校门口有家「青岛海鲜」。先来个近的。', 'ayuan-20260912'],
  ['18:05', 'self', '走，鱿鱼和蛤蜊都要。'],
])
scene('ayuan', '2026-11-20', [
  ['20:22', 'other', '第四次去了，老板都记得我们点什么。', 'ayuan-20261120'],
  ['20:25', 'self', '我回宿舍又翻到那份攻略了，一直没舍得删。'],
])

// Dates deliberately straddle midnight and include an unconfirmed invitation.
scene('ayuan', '2026-03-17', [
  ['23:48', 'self', '先睡了，晚安！'], ['23:49', 'other', '晚安'],
  ['23:52', 'other', '等一下，你那天说的青旅，真的有海景吗？'],
  ['23:54', 'self', '我去翻翻评论。'],
])
scene('ayuan', '2026-03-18', [
  ['00:03', 'self', '有，在楼顶晾衣服的时候看得见。'], ['00:05', 'other', '那我多带两件。'],
])
scene('ayuan', '2026-05-08', [
  ['17:16', 'other', '明天我请你吃拉面。'], ['17:17', 'self', '好，还是北门那家吧。'],
])
scene('ayuan', '2026-05-09', [
  ['19:36', 'self', '谢谢你请我吃拉面！'], ['19:37', 'other', '下回试试他家的拌面。'],
])
scene('ayuan', '2026-10-07', [
  ['17:45', 'self', '下次我请你吃火锅。'], ['17:46', 'other', '等天冷了去！'],
])
scene('ayuan', '2026-11-21', [
  ['23:12', 'other', '晚安'], ['23:13', 'self', '晚安，早点睡'],
  ['23:19', 'self', '对了，那份攻略还叫最终版吗？'], ['23:20', 'other', '叫最终版（真的）。'],
  ['23:24', 'self', '下次直接改成出发吧。'],
])
for (const [index, date] of ['02-17', '04-02', '06-06', '07-22', '09-11', '10-26', '11-08', '11-24'].entries()) {
  scene('ayuan', '2026-' + date, [
    ['23:30', index % 2 ? 'self' : 'other', '晚安！'],
    ['23:' + ['30:00', '30:04', '30:09', '30:26', '30:36', '30:45', '31:21', '33:05'][index],
      index % 2 ? 'other' : 'self', '晚安', 'ayuan-goodnight-' + date],
  ])
}

// An identical invitation in different contexts, including an ambiguous reply.
scene('linzhou', '2026-02-28', [
  ['20:34', 'self', '排位差一个打野。'], ['20:35', 'self', '来吗？'],
  ['20:36', 'other', '来，等我上号。'],
])
scene('xiaoman', '2026-05-23', [
  ['17:41', 'self', '食堂新开那家砂锅，今天不用排队。'], ['17:42', 'self', '来吗'],
  ['17:43', 'other', '改天吧，今晚要赶论文。'],
])
scene('linzhou', '2026-08-19', [
  ['21:28', 'self', '三排还差一个。'], ['21:29', 'self', '来吗'],
  ['21:31', 'other', '好！'],
])
scene('aning', '2026-10-17', [
  ['15:17', 'self', '来吗？'], ['15:18', 'other', '去哪儿？'],
])

const smallTalk: Record<string, [string, string][]> = {
  ayuan: [
    ['老地方？靠窗的座还有。', '行，给我放个包。'], ['要去食堂了，给你带一份？', '好，今天想吃番茄鸡蛋。'],
    ['下楼打会儿球？', '等我把鞋换了。'], ['你看，又是楼下那只猫。', '它今天也在晒太阳。'],
    ['我的充电线是不是在你桌上？', '在，回来拿吧。'],
  ],
  xiaoman: [
    ['你上次说的那本书，我借到了。', '读完告诉我你喜欢哪一段。'],
    ['这片晚霞跟橘子汽水一个颜色。', '在阳台看到了！'],
    ['我在图书馆门口，往左看。', '看见你了。'],
  ],
  linzhou: [
    ['周末的展览有空一起看吗？', '把地址发我看看。'],
    ['你推荐的歌，我单曲循环到现在。', '前奏一响就听出来吧。'],
    ['上次的合照整理好了。', '收到，我留一份。'],
  ],
  aning: [
    ['在老地方买面包，要带一个吗？', '帮我拿一个红豆的。'],
    ['今天绕湖走了一圈，风挺舒服。', '下次我也跟上。'],
    ['你的面试怎么样呀？', '刚结束，晚点慢慢说。'],
  ],
  dorm: [
    ['谁在宿舍呀？忘带钥匙了。', '我在，敲门就行。'],
    ['快递到菜鸟了，有人顺路吗？', '我下课捎回来。'],
    ['晚上老地方集合？', '收到，给你们占座。'],
  ],
}

const storyDays = new Set(messages.map(message => message.at.slice(0, 10)))
const regularity = [43, 29, 21, 18, 26]
let seed = 892
function sample(max: number) {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
  return Math.floor(seed / 4294967296 * max)
}
for (let day = Date.UTC(2025, 11, 1); day <= Date.UTC(2026, 10, 30); day += 86400000) {
  const date = new Date(day).toISOString().slice(0, 10)
  contacts.forEach((contact, index) => {
    if (sample(100) >= regularity[index] || (contact.id === 'ayuan' && storyDays.has(date))) return
    const pair = smallTalk[contact.id][sample(smallTalk[contact.id].length)]
    const hour = String(8 + sample(14)).padStart(2, '0')
    const minute = 5 + sample(45)
    scene(contact.id, date, [
      [`${hour}:${String(minute).padStart(2, '0')}`, 'other', pair[0]],
      [`${hour}:${String(minute + 3).padStart(2, '0')}`, 'self', pair[1]],
    ])
    if (contact.kind === 'group') messages[messages.length - 2].senderName = contacts[sample(4)].name
  })
}

messages.sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id))
export const demoArchive: Archive = { contacts, messages }
