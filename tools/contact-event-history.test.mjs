import assert from 'node:assert/strict'
import { after, beforeEach, test } from 'node:test'
import { createServer } from 'vite'

const vite = await createServer({
  configFile: false, server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true },
})
after(() => vite.close())
const { analysisFingerprint, collectedEventIds, findContactAnalysis, indexContactEvents, readContactAnalyses, readContactAnalysis, saveContactAnalysis } =
  await vite.ssrLoadModule('/src/domain/contactEvents.ts')

const contact = 'fixture-only'
const legacyKey = 'wejourney.contact-events.v2.' + contact
const currentKey = 'wejourney.contact-events.v3.' + contact
const first = { start: '2026-01-01', end: '2026-01-31' }
const second = { start: '2026-02-01', end: '2026-02-28' }
const citation = (id, sourceIds = ['a'], detail = {}) => ({
  id, sourceIds, title: '河边散步', summary: '记起从河边回家的那条路。', category: 'ordinary', status: 'happened', ...detail,
})
const record = (range, ids, events, eventLimit = 12) => ({
  range, fingerprint: analysisFingerprint(ids.map(id => ({ id }))), events, eventLimit,
})

let storage
let quota
beforeEach(() => {
  storage = new Map()
  quota = Infinity
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: key => storage.get(key) ?? null,
    setItem: (key, value) => {
      if (value.length > quota) throw Error('quota')
      storage.set(key, value)
    },
    removeItem: key => storage.delete(key),
  } })
})

test('review and append both detect a collected event by exact citations, scoped to its friend', () => {
  saveContactAnalysis(contact, record(first, ['a','b'], [citation('old', ['a','b'])]))
  const candidates = [citation('new',['b','a']), citation('another',['a','c'])]
  const chapters = [{eventIds:['old']}]
  assert.deepEqual([...collectedEventIds(contact, chapters, candidates)], ['old','new'])
  assert.deepEqual([...collectedEventIds('different', chapters, candidates)], ['old'])
})

test('migrates the previous latest result and reuses each exact date range separately per friend', () => {
  const january = record(first, ['a'], [citation('event-a')])
  const february = record(second, ['b', 'c'], [citation('event-b', ['b', 'c'])])
  storage.set(legacyKey, JSON.stringify(january))
  assert.deepEqual(readContactAnalysis(contact), january)
  assert.equal(saveContactAnalysis(contact, february), true)
  assert.deepEqual(readContactAnalyses(contact), [february, january])
  assert.deepEqual(readContactAnalysis(contact), february)
  assert.deepEqual(findContactAnalysis(contact, first, [{ id: 'a' }]), january)
  assert.deepEqual(findContactAnalysis(contact, second, [{ id: 'c' }, { id: 'b' }], 12), february)
  assert.equal(findContactAnalysis(contact, second, [{ id: 'b' }]), undefined)
  assert.equal(findContactAnalysis(contact, second, [{ id: 'b' }, { id: 'c' }], 8), undefined)
  assert.deepEqual(readContactAnalyses('another-fixture'), [])
  assert.equal(storage.has(legacyKey), false)
})

test('keeps range versions for different message sets and replaces an exact rerun', () => {
  const original = record(first, ['a'], [citation('event-a')])
  const appended = record(first, ['a', 'b'], [citation('event-b', ['a', 'b'])])
  const rerun = record(first, ['a', 'b'], [], 12)
  assert.ok(saveContactAnalysis(contact, original))
  assert.ok(saveContactAnalysis(contact, appended))
  assert.ok(saveContactAnalysis(contact, rerun))
  assert.deepEqual(readContactAnalyses(contact), [rerun, original])
})

test('browsing groups stable IDs and identical source sets without merging partial overlaps', () => {
  const newest = citation('current', ['b', 'a', 'b'])
  const older = citation('old-chapter-id', ['a', 'b'], { category: 'plan' })
  const sameId = citation('current', ['a', 'c'])
  const partial = citation('different-story', ['a', 'n'])
  const indexed = indexContactEvents([[newest, partial], [older, sameId]])
  assert.deepEqual(indexed.map(({ event, aliases }) => [event.id, event.sourceIds, aliases]), [
    ['current', ['b', 'a'], ['current', 'old-chapter-id']],
    ['different-story', ['a', 'n'], ['different-story']],
  ])
})

test('bounds per-friend history and preserves the latest result when storage needs less space', () => {
  for (let day = 1; day <= 20; day++) {
    const date = '2026-01-' + String(day).padStart(2, '0')
    assert.ok(saveContactAnalysis(contact, record({ start: date, end: date }, ['a'], [citation('event-' + day)])))
  }
  assert.equal(readContactAnalyses(contact).length, 16)
  assert.equal(readContactAnalysis(contact).events[0].id, 'event-20')
  const latest = record(second, ['b'], [citation('event-latest', ['b'])])
  quota = JSON.stringify([latest]).length
  assert.ok(saveContactAnalysis(contact, latest))
  assert.deepEqual(readContactAnalyses(contact), [latest])
  quota = 1
  assert.equal(saveContactAnalysis(contact, record(first, ['a'], [])), false)
  assert.deepEqual(readContactAnalyses(contact), [latest])
})

test('corrupt history falls back to the legacy value and ignores unrelated fields on save', () => {
  const prior = record(first, ['a'], [citation('event-a')])
  storage.set(currentKey, '[')
  storage.set(legacyKey, JSON.stringify(prior))
  assert.deepEqual(readContactAnalysis(contact), prior)
  assert.ok(saveContactAnalysis(contact, record(second, ['b'], [citation('event-b', ['b'], { rawChat: 'must not persist' })])))
  assert.doesNotMatch(storage.get(currentKey), /rawChat|must not persist/)
})
