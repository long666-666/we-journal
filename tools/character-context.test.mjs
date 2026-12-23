import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createServer } from 'vite'

const vite = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true } })
after(() => vite.close())
const { buildCharacterContexts, describePair, readGenderSettings, saveGenderSettings, buildCharacterProfiles, storeProfiles } =
  await vite.ssrLoadModule('/src/domain/characterContext.ts')

function contexts(...lines) {
  return buildCharacterContexts({
    contacts: [
      { id: 'wxid_a', kind: 'private', name: '小满' },
      { id: 'wxid_b', kind: 'private', name: '阿宝' },
      { id: 'room', kind: 'group', name: '同学群' },
    ],
    messages: lines.map(([sender, text, contactId = 'wxid_a'], i) => ({
      id: 'msg_' + i, contactId, sender, text, at: new Date(i * 86400000).toISOString(),
    })),
  })
}

test('historical self and friend cues stay separate and expose only normalized attributes', () => {
  const data = contexts(['self', '我是个男生啊'], ['other', '我女的'],
    ['self', '我是程序员，明天去海棠街接小满'], ['other', '我刚剪了短发'], ['other', '我平时戴眼镜'],
    ['self', '我是女生', 'room'], ['other', '我是老师', 'room'], ['other', '今天晚饭吃什么'])
  assert.equal(data.get('wxid_a'), '我/self：性别男，程序员。好友/other：性别女，短发，戴眼镜。')
  assert.equal(data.get('wxid_b'), '我/self：性别男。好友/other：性别未确定。')
  assert.equal(data.has('room'), false)
  assert.doesNotMatch([...data.values()].join(''), /wxid_|msg_|小满|海棠街|晚饭/)
})

test('second-person statements describe the listener, explicit self-identification takes precedence', () => {
  const data = contexts(['other', '你是女生呀'], ['self', '你是男生'], ['other', '我是女生'])
  assert.equal(data.get('wxid_a'), '我/self：性别女。好友/other：性别女。')
  assert.equal(data.get('wxid_b'), '我/self：性别未确定。好友/other：性别未确定。')
})

test('conflicting statements, quoted lines, jokes and third parties cannot establish gender', () => {
  const data = contexts(['self', '我是男生'], ['self', '我是女生'],
    ['other', '我是女生，开玩笑的'], ['other', '我是男生？'], ['other', '我朋友是男生'],
    ['other', '她说“我是女生”'], ['other', '我是男生，剧本里这样写'], ['other', '我在读计算机专业'])
  assert.equal(data.get('wxid_a'), '我/self：性别未确定。好友/other：性别未确定，计算机专业。')
  assert.equal(data.get('wxid_b'), '我/self：性别未确定。好友/other：性别未确定。')
})

test('local corrections survive refresh and import, share only self and stay separate from demos', () => {
  const storage = new Map()
  const previous = globalThis.localStorage
  globalThis.localStorage = { setItem: (k, v) => storage.set(k,v), getItem: k => storage.get(k) ?? null }
  try {
    const profiles = buildCharacterProfiles({ contacts: [{id:'a', kind:'private'}], messages: [
      { contactId:'a', sender:'other', text:'我是女生，私密原话' }] })
    saveGenderSettings('a', false, { self:'男', other:'男' })
    storeProfiles(profiles, false)
    assert.equal(describePair(profiles.get('a'), readGenderSettings('a', false)), '我/self：性别男。好友/other：性别男。')
    assert.deepEqual(readGenderSettings('b', false), { self:'男', other:'自动' })
    assert.deepEqual(readGenderSettings('a', true), { self:'自动', other:'自动' })
    saveGenderSettings('a', false, { self:'未确定', other:'自动' })
    assert.equal(describePair(profiles.get('a'), readGenderSettings('a', false)), '我/self：性别未确定。好友/other：性别女。')
    assert.doesNotMatch(JSON.stringify([...storage]), /私密原话/)
  } finally { if (previous) globalThis.localStorage = previous; else delete globalThis.localStorage }
})
