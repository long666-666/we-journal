import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createServer } from 'vite'

const vite = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
})
after(() => vite.close())
const { buildGalaxyModel } = await vite.ssrLoadModule('/src/domain/galaxyModel.ts')

const contacts = [
  { id: 'a', name: '甲', kind: 'private' },
  { id: 'b', name: '乙', kind: 'private' },
]
const message = (id, contactId, at, sender = 'other', text = '在吗') => ({ id, contactId, at, sender, text })

test('history is month-aligned and events only describe observed messages', () => {
  const messages = [
    message('a3', 'a', '2026-03-01T12:00:00'),
    message('b1', 'b', '2026-02-03T20:00:00'),
    message('a1', 'a', '2026-01-01T23:30:00'),
    message('a2', 'a', '2026-01-02T00:10:00'),
  ]
  const model = buildGalaxyModel(contacts, messages)
  assert.deepEqual(model.months, ['2026-01', '2026-02', '2026-03'])
  const a = model.byId.get('a')
  assert.ok(a)
  assert.equal(a.history.length, model.months.length)
  assert.deepEqual(a.history.map(epoch => epoch.count), [2, 0, 1])
  assert.equal(a.history[1].quietMonths, 1)
  assert.equal(a.history[2].returnDays, 58)
  assert.equal(a.history[0].newborn, true)
  assert.equal(a.history[1].newborn, false)
  assert.equal(model.events[0].arrivals, 1)
  assert.equal(model.events[1].arrivals, 1)
  assert.equal(model.events[2].reunions, 1)
  assert.match(model.events[2].note, /隔了 58 天，你和甲又聊上了/)
})

test('history and layout are independent of message order', () => {
  const messages = [
    message('a1', 'a', '2026-01-01T10:00:00'),
    message('a2', 'a', '2026-03-01T10:00:00'),
    message('b1', 'b', '2026-02-03T20:00:00'),
  ]
  const first = buildGalaxyModel(contacts, messages)
  const second = buildGalaxyModel(contacts, [...messages].reverse())
  assert.deepEqual(second.months, first.months)
  assert.deepEqual(second.events, first.events)
  assert.deepEqual(second.byId.get('a').history, first.byId.get('a').history)
  assert.deepEqual(second.byId.get('a').point, first.byId.get('a').point)
})

test('rings require a year of history and six active months, night light needs a sample', () => {
  const messages = [1, 2, 3, 7, 10, 12].flatMap(month => Array.from({ length: 4 }, (_, i) =>
    message('m' + month + i, 'a', '2026-' + String(month).padStart(2, '0') + '-06T23:0' + i + ':00')))
  const { history } = buildGalaxyModel(contacts, messages).byId.get('a')
  assert.equal(history[0].nocturnal, false)
  assert.equal(history[2].nocturnal, true)
  assert.equal(history[10].veteran, false)
  assert.equal(history[11].veteran, true)
  assert.ok(history[5].orbitScale > history[2].orbitScale)
  assert.equal(history[11].activeDays, 6)
})
