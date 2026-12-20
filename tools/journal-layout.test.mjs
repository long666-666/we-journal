import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createServer } from 'vite'

// Use the same TypeScript loader as the app, without starting its API or job queue.
const vite = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true } })
after(() => vite.close())
const { paginateDraft, PAPER_METRICS } = await vite.ssrLoadModule('/src/features/journal/layout.ts')
globalThis.document = { createElement: () => ({ getContext: () => null }) }

function section(id, texts, illustrated = false) {
  return {
    id, title: '留在聊天里的约定', note: '那张票还在。', accent: 'none', accentText: '', accentAfter: 0,
    visual: illustrated ? { kind: 'object', artwork: 'fixture', objectPlacement: 'inline' } : undefined,
    entries: texts.map((text, i) => ({ text, date: '2026-12-' + (10 + i), id: id + '-' + i, sourceId: id + '-source-' + i })),
  }
}
const draft = (...sections) => ({ sections, closingNote: '' })
const bounds = ratio => new Map([['one', { ratio, cutout: false, crop: { x: 0, y: 0, width: 1, height: 1 } }]])
const rows = page => page.items.flatMap(item => item.kind === 'entry' ? item.rows : [])
const fits = page => assert.ok(page.used <= PAPER_METRICS.bodyHeight, 'content exceeds the paper')
const intersects = (row, box) => row.x < box.x + box.width && row.x + row.width > box.x &&
  row.y < box.y + box.height && row.y + row.height > box.y

test('two short memories share a page with separate links and notes', () => {
  const pages = paginateDraft(draft(section('a', ['吃了一碗热面。']), section('b', ['明天见。'])))
  assert.equal(pages.length, 1)
  assert.equal(pages[0].sections.length, 2)
  assert.deepEqual(pages[0].sourceIds, ['a-source-0', 'b-source-0'])
  assert.ok(pages[0].sections.every(part => part.note))
  fits(pages[0])
})

test('landscapes are mounted between paragraphs without interrupting a sentence', () => {
  const chapter = section('one', ['海边的明信片'.repeat(9), '去年的旅行攻略'.repeat(6)], true)
  const [page] = paginateDraft(draft(chapter), false, bounds(1.9))
  const [first, second] = page.items
  assert.equal(page.art.layout, 'wide')
  assert.ok(page.art.width > 380)
  assert.ok(first.rows.at(-1).y + first.rows.at(-1).height < page.art.y)
  assert.ok(second.rows[0].y >= page.art.y + page.art.height)
  fits(page)
})

test('rows avoid a moved picture and return to full width below it', () => {
  const chapter = section('one', ['藏在抽屉里的车票'.repeat(34)], true)
  const book = draft(chapter)
  for (const side of ['left', 'right']) {
    chapter.artLayout = side
    const place = { x: side === 'left' ? 1 : -1, y: 3, scale: 1.15 }
    book.placements = { '["chapter-art","one"]': place }
    const pages = paginateDraft(book, false, bounds(1.15))
    const { art } = pages[0]
    const box = { x: art.x + place.x * 6.2, y: art.y + place.y * 6.2,
      width: art.width * place.scale, height: art.height * place.scale }
    assert.ok(rows(pages[0]).every(row => !intersects(row, box)))
    assert.ok(rows(pages[0]).some(row => row.width < PAPER_METRICS.columnWidth))
    assert.equal(rows(pages.at(-1)).at(-1).width, PAPER_METRICS.columnWidth)
    pages.forEach(fits)
  }
  book.placements['["chapter-art","one"]'].hidden = true
  assert.ok(!paginateDraft(book)[0].art)
})

test('continuations retain every grapheme, one illustration, one insert and a single final note', () => {
  for (const ratio of [.4, 1, 1.5, 2.2]) {
    for (const size of [14, 60, 230, 580, 901]) {
      const texts = ['想说的那些话。'.repeat(10), '海'.repeat(size) + '👩‍🚀，走吧。', '晚安。']
      const chapter = { ...section('one', texts, true), accent: 'ticket', accentText: '青岛｜待出票', accentAfter: 1 }
      const pages = paginateDraft({ ...draft(chapter), closingNote: '故事还没讲完。'.repeat(8) }, false, bounds(ratio))
      assert.equal(pages.flatMap(rows).map(row => row.text).join(''), texts.join(''))
      assert.equal(pages.filter(page => page.visual).length, 1)
      assert.equal(pages.filter(page => page.note).length, 1)
      assert.equal(pages.at(-1).note, chapter.note)
      assert.ok(pages.at(-1).closingNote)
      const insert = pages.filter(page => page.items.some(item => item.kind === 'accent'))
      assert.equal(insert.length, 1)
      assert.ok(insert[0].sourceIds.includes('one-source-1'))
      assert.ok(pages.every(page => page.sourceIds.length))
      pages.forEach(fits)
    }
  }
})
