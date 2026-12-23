import type { Archive, Message } from './types'
import { isSystemMessage } from './editorialMessages'

type Role = { explicit: Set<string>; addressed: Set<string>; work: string; hair: string; glasses: string }
const role = (): Role => ({ explicit: new Set(), addressed: new Set(), work: '', hair: '', glasses: '' })
const genders = '(男生|女生|男孩|女孩|男性|女性|男的|女的|男人|女人)'
const selfGender = new RegExp('^我(?:本人)?(?:也|就|可|本来)?是(?:一?个|一名|个)?' + genders + '(?:[啊呀嘛哈呢哦啦哇诶吧]?$|[，,。！!\\s])')
const otherGender = new RegExp('^你(?:本人)?(?:也|就|本来)?是(?:一?个|一名|个)?' + genders + '(?:[啊呀嘛呢哦啦]?$|[，,。！!\\s])')
const roleGender = /^我(?:是|作为)(?:你|你的)(男朋友|女朋友|哥哥|姐姐|妹妹|弟弟|老公|老婆)(?=$|[啊呀嘛，,。！!\s])/
const work = /^我(?:现在|目前|今年)?(?:是(?:一?个|一名)?|在读|读|上)(大学生|大[一二三四]|研[一二三]|研究生|高中生|学生|老师|教师|程序员|设计师|工程师|医生|护士|厨师|实习生|计算机专业)(?=$|[啊呀嘛呢了，,。！!\s])/
const hair = /^我(?:现在|刚刚?|一直)?(?:是|留着?|剪了?|剪成了?|染了?|换成了?)(?:一头|个)?(短发|长发|齐肩发|寸头|卷发|马尾|黑发|棕发)(?=$|[啊呀嘛呢了，,。！!\s])/
const toGender = (value: string) => /^(?:男|哥哥|弟弟|老公)/.test(value) ? '男' : '女'
export type Gender = '男' | '女' | '未确定'
export type GenderChoice = Gender | '自动'
export type PersonInfo = {
  gender: Gender
  source: '本人自述' | '对方明确描述' | '其他私聊中的自述' | '线索冲突' | '暂无明确线索'
  details: string[]
}
export type CharacterPair = { self: PersonInfo; other: PersonInfo }
export type GenderSettings = { self: GenderChoice; other: GenderChoice }
const choose = (values: Set<string>): Gender => values.size === 1 ? [...values][0] as Gender : '未确定'
function summary(person: Role, fallback?: Set<string>) {
  const evidence = person.explicit.size ? person.explicit : fallback?.size ? fallback : person.addressed
  const source: PersonInfo['source'] = evidence.size > 1 ? '线索冲突' : !evidence.size ? '暂无明确线索'
    : person.explicit.size ? '本人自述' : fallback?.size ? '其他私聊中的自述' : '对方明确描述'
  return { gender: choose(evidence), source, details: [person.work, person.hair, person.glasses].filter(Boolean) }
}

// Run once per loaded archive, before date filtering. Keep only normalized
// attributes, never original quotes, account IDs, avatars or private names.
export function buildCharacterProfiles(archive: Archive) {
  const privateIds = new Set(archive.contacts.filter(contact => contact.kind === 'private').map(contact => contact.id))
  const roles = new Map<string, Record<Message['sender'], Role>>()
  const narrator = new Set<string>()
  for (const msg of archive.messages) {
    if (!privateIds.has(msg.contactId) || msg.text.length > 180) continue
    const line = msg.text.trim()
    if (!/^[我你]/.test(line) || /[?？“”「」"：:【\n]|假如|如果|玩笑|扮演|剧本|假装|要是|才怪|哈哈|角色|其实不是|逗你|骗你|虚构|反串|并不是|说着玩|搞错了/.test(line) || isSystemMessage(msg)) continue
    const pair = roles.get(msg.contactId) ?? { self: role(), other: role() }
    roles.set(msg.contactId, pair)
    const speaker = pair[msg.sender]
    const listener = pair[msg.sender === 'other' ? 'self' : 'other']
    const gender = selfGender.exec(line)?.[1] ?? roleGender.exec(line)?.[1] ??
      /^我(?:本人)?(?:性别(?:是|为)?|是)(男|女)(?:性|生)?(?:[啊呀嘛呢哦啦哇诶]?)(?=$|[，,。！!\s])/.exec(line)?.[1] ??
      /^我(?:本人)?(男的|女的)(?:[啊呀嘛呢哦啦]?$|[，,。！!\s])/.exec(line)?.[1] ??
      /^我(?:一个|这(?:个|种)|作为一?个)(男生|女生|男孩|女孩|男人|女人)(?:都|还|也|怎么|居然|竟然)/.exec(line)?.[1]
    if (gender) {
      speaker.explicit.add(toGender(gender))
      if (msg.sender === 'self') narrator.add(toGender(gender))
    }
    const addressed = otherGender.exec(line)?.[1] ??
      /^你(?:一个|这(?:个|种))(男生|女生|男孩|女孩|男人|女人)(?:都|还|也|怎么|居然|竟然)/.exec(line)?.[1]
    if (addressed) listener.addressed.add(toGender(addressed))
    speaker.work = work.exec(line)?.[1] ?? speaker.work
    speaker.hair = hair.exec(line)?.[1] ?? speaker.hair
    if (/^我(?:平时|一直|每天|现在都)(?:都)?戴(?:着)?眼镜/.test(line)) speaker.glasses = '戴眼镜'
    if (/^我(?:现在|平时|一直)?不戴眼镜/.test(line)) speaker.glasses = ''
  }
  const result = new Map<string, CharacterPair>()
  for (const id of privateIds) {
    const pair = roles.get(id) ?? { self: role(), other: role() }
    result.set(id, { self: summary(pair.self, narrator), other: summary(pair.other) })
  }
  return result
}

export function describePair(pair: CharacterPair, choices?: GenderSettings) {
  const describe = (who: keyof CharacterPair) => {
    const person = pair[who]
    const choice = choices?.[who] ?? '自动'
    const gender = choice === '自动' ? person.gender : choice
    return ['性别' + gender, ...person.details].join('，')
  }
  return '我/self：' + describe('self') + '。好友/other：' + describe('other') + '。'
}

export function buildCharacterContexts(archive: Archive) {
  return new Map([...buildCharacterProfiles(archive)].map(([id, pair]) => [id, describePair(pair)]))
}

// The observed history and explicit corrections live separately. Re-importing,
// changing dates or regenerating a book never resets a manual choice.
export const backgroundKey = (demo: boolean) => 'wejourney.background.v1.' + (demo ? 'demo' : 'archive')
export function storeProfiles(profiles: Map<string, CharacterPair>, demo: boolean) {
  localStorage.setItem(backgroundKey(demo) + '.observed', JSON.stringify([...profiles]))
}

function choicesFor(demo: boolean) {
  const raw = localStorage.getItem(backgroundKey(demo) + '.choices')
  const data: unknown = raw ? JSON.parse(raw) : []
  const choices = new Map<string, GenderChoice>()
  if (!Array.isArray(data)) throw Error('人物背景记录无法读取。')
  for (const row of data) {
    if (Array.isArray(row) && typeof row[0] === 'string' && ['男','女','未确定'].includes(row[1])) {
      choices.set(row[0], row[1])
    }
  }
  return choices
}

export function readGenderSettings(contactId: string, demo: boolean): GenderSettings {
  const choices = choicesFor(demo)
  return { self: choices.get('self') ?? '自动', other: choices.get('other.' + contactId) ?? '自动' }
}

export function saveGenderSettings(contactId: string, demo: boolean, next: GenderSettings) {
  const choices = choicesFor(demo)
  for (const who of ['self', 'other'] as const) {
    const key = who === 'self' ? 'self' : 'other.' + contactId
    if (next[who] === '自动') choices.delete(key)
    else choices.set(key, next[who])
  }
  localStorage.setItem(backgroundKey(demo) + '.choices', JSON.stringify([...choices]))
}
