import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createServer } from 'vite'

const vite = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true } })
after(() => vite.close())
const { inspectArtwork, artBoundsFor } = await vite.ssrLoadModule('/src/features/journal/artBounds.ts')
const { isJournalDraft } = await vite.ssrLoadModule('/src/features/journal/draft.ts')
const visual = { kind: 'object', scene: true, objectPlacement: 'inline', artwork: 'data:image/png;base64,AAAA' }
const full = { x: 0, y: 0, width: 1, height: 1 }

function scan(pixel, ratio = 1) {
  const rgba = new Uint8ClampedArray(100 * 100 * 4)
  for (let y = 0; y < 100; y++) for (let x = 0; x < 100; x++) rgba.set(pixel(x, y), (y * 100 + x) * 4)
  return inspectArtwork(rgba, 100, 100, ratio)
}
const scene = (x, y) => y > 30 && y < 82 && x > 10 && x < 90
  ? [(x % 3) * 100, (y % 4) * 70, 180, 255] : [185, 166, 149, 255]

test('square scene reframes around the subject while preserving its lower edge', () => {
  const art = artBoundsFor(scan(scene), { visual })
  assert.ok(art.ratio >= 1.28 && art.ratio <= 1.5)
  assert.ok(art.crop.y < .3 && art.crop.y + art.crop.height > .82)
  assert.equal(art.crop.width, 1)
  assert.equal(art.cutout, false)
})

test('full-height activity, wide originals, empty scenes and old uploads keep the source framing', () => {
  for (const source of [scan((x, y) => [(x % 3) * 100, (y % 4) * 80, 0, 255]), scan(scene, 1.8),
    scan(() => [30, 30, 30, 255])]) assert.deepEqual(artBoundsFor(source, { visual }).crop, full)
  assert.deepEqual(artBoundsFor(scan(scene), { visual: { ...visual, scene: undefined } }).crop, full)
})

test('white and transparent sticker surrounds are trimmed but full view stays available', () => {
  for (const alpha of [0, 255]) {
    const art = scan((x, y) => Math.hypot(x - 50, y - 50) < 25 ? [210, 44, 15, 255] : [255, 255, 255, alpha])
    assert.equal(art.cutout, true)
    assert.ok(art.crop.width > .5 && art.crop.width < .65)
    assert.deepEqual(artBoundsFor(art, { visual, artCrop: 'full' }).crop, full)
  }
})

test('a saved crop is normalized to the full image, can be reset and rejects invalid coordinates', () => {
  const source = scan(scene, 1.2)
  const artCrop = { x: .1, y: .3, width: .75, height: .5 }
  const section = { id: 'a', title: '一页', entries: [], accent: 'none', accentText: '', accentAfter: 0, visual, artCrop }
  const draft = { version: 1, title: '', coverTitle: '', coverCaption: '', closingNote: '', sections: [section] }
  assert.ok(isJournalDraft(JSON.parse(JSON.stringify(draft))))
  assert.ok(Math.abs(artBoundsFor(source, section).ratio - 1.8) < .0001)
  assert.equal(artBoundsFor(source, { ...section, artCrop: 'full' }).ratio, 1.2)
  section.artCrop = { ...artCrop, y: .9 }
  assert.ok(!isJournalDraft(draft))
})
