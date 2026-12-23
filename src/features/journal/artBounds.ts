import { useEffect, useMemo, useRef, useState } from 'react'
import type { JournalSection } from './draft'

export type ArtBounds = {
  ratio: number
  cutout: boolean
  crop: { x: number; y: number; width: number; height: number }
}

const fullFrame = { x: 0, y: 0, width: 1, height: 1 }
type Frame = ArtBounds['crop']
type ArtScan = { originalRatio: number; cutout: boolean; crop: Frame; sceneCrop?: Frame }

// Providers often return a square. Estimate where the detail is along its
// vertical axis before considering a landscape crop. Don't trim a busy edge
// just to fill a wider slot. A small high-contrast subject near either end
// also gets a vote via the busiest strip, even if most of its row is quiet.
function sceneFrame(data: Uint8ClampedArray, width: number, height: number, ratio: number): Frame | undefined {
  if (ratio < .9 || ratio >= 1.28 || Math.min(width, height) < 48) return
  const rows = new Float64Array(height)
  const strips = new Float64Array(8)
  let peak = 0
  for (let y = 1; y < height - 1; y++) {
    strips.fill(0)
    for (let x = 1; x < width - 1; x++) {
      const i = (y * width + x) * 4
      if (data[i + 3] < 245) return
      let contrast = 0
      for (let c = i; c < i + 3; c++) {
        contrast = Math.max(contrast, Math.abs(data[c - 4] - data[c + 4]), Math.abs(data[c - width * 4] - data[c + width * 4]))
      }
      const detail = Math.max(0, contrast - 12)
      strips[Math.floor(x * 8 / width)] += detail
      rows[y] += detail
    }
    rows[y] += Math.max(...strips)
    peak = Math.max(peak, rows[y])
  }
  const sum = new Float64Array(height + 1)
  for (let i = 0; i < height; i++) sum[i + 1] = sum[i] + rows[i]
  const total = sum[height]
  if (total < width * height * .4) return

  // Keep the complete width. Try the generous 3:2 view first, then allow
  // more height when the composition needs it. Fall back to the source.
  const pad = Math.ceil(height * .035)
  const min = Math.ceil(height * Math.max(.68, ratio / 1.5))
  const max = Math.floor(height * ratio / 1.28)
  const trim = Math.round(height * .25)
  const busy = (v: number) => v >= Math.max(peak * .62, total / height * 1.4)
  const first = rows.findIndex(busy)
  let last = height - 1
  while (last >= 0 && !busy(rows[last])) last--
  for (let h = min; h <= max; h++) {
    let best = Infinity, start = 0
    for (let y = Math.max(0, height - h - trim); y <= Math.min(trim, height - h); y++) {
      const end = y + h
      if (first >= 0 && ((y > 0 && y + pad > first) || (end < height && end - pad <= last))) continue
      const loss = (total - sum[end] + sum[y]) / total
      if (loss > .14) continue
      const margin = sum[Math.min(height, y + pad)] - sum[y] + sum[end] - sum[end - pad]
      const penalty = loss + margin / total * .6 + Math.abs((y + end) / height - 1) * .06
      if (penalty < best) { best = penalty; start = y }
    }
    if (Number.isFinite(best)) return { x: 0, y: start / height, width: 1, height: h / height }
  }
}

export function inspectArtwork(data: Uint8ClampedArray, width: number, height: number, originalRatio: number): ArtScan {
  const full = { originalRatio, cutout: false, crop: fullFrame }
  const transparent = data[3] < 12
  let left = width, top = height, right = 0, bottom = 0, ink = 0
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4
      const alpha = data[i + 3]
      if (transparent ? alpha < 12 :
        alpha >= 245 && Math.min(data[i], data[i + 1], data[i + 2]) >= 244) continue
      if (!x || !y || x === width - 1 || y === height - 1) {
        return { ...full, sceneCrop: sceneFrame(data, width, height, originalRatio) }
      }
      left = Math.min(left, x)
      top = Math.min(top, y)
      right = Math.max(right, x + 1)
      bottom = Math.max(bottom, y + 1)
      ink++
    }
  }
  // Keep existing white picture borders, remove only isolated sticker margins.
  if (ink < 12 || (!transparent && ink > (right - left) * (bottom - top) * .95)) return full
  const pad = Math.max(2, Math.ceil(Math.max(width, height) * .025))
  const x = Math.max(0, left - pad) / width
  const y = Math.max(0, top - pad) / height
  return { originalRatio, cutout: true, crop: {
    x, y, width: Math.min(width, right + pad) / width - x, height: Math.min(height, bottom + pad) / height - y,
  } }
}

export function artBoundsFor(scan: ArtScan, section: Pick<JournalSection, 'visual' | 'artCrop'>): ArtBounds {
  const { artCrop, visual } = section
  const auto = visual?.kind === 'object' && visual.scene && scan.sceneCrop ? scan.sceneCrop : scan.crop
  const crop = artCrop === 'full' ? fullFrame : artCrop ?? auto
  return { crop, ratio: scan.originalRatio * crop.width / crop.height, cutout: scan.cutout }
}

// These are display coordinates only. Retain the original raster in the book,
// including any margins the user might want when changing the layout later.
async function measureArtwork(source: string): Promise<ArtScan> {
  const image = new Image()
  const full = { originalRatio: 1, cutout: false, crop: fullFrame }
  try {
    image.src = source
    await image.decode()
    full.originalRatio = image.naturalWidth / image.naturalHeight
    const scale = Math.min(1, 192 / Math.max(image.naturalWidth, image.naturalHeight))
    const canvas = document.createElement('canvas')
    const width = canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
    const height = canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
    const context = canvas.getContext('2d')
    if (!context || Math.min(width, height) < 12) return full
    context.drawImage(image, 0, 0, width, height)
    const { data } = context.getImageData(0, 0, width, height)

    return inspectArtwork(data, width, height, full.originalRatio)
  } catch {
    return full
  }
}

export function useArtBounds(sections: Pick<JournalSection,'id'|'visual'|'artCrop'>[]): ReadonlyMap<string, ArtBounds> {
  const cache = useRef(new Map<string, Promise<ArtScan>>())
  const [measured, setMeasured] = useState(new Map<string, ArtScan>())

  useEffect(() => {
    const sources = new Set(sections.flatMap(section => section.visual ? [section.visual.artwork] : []))
    const jobs = cache.current
    for (const key of jobs.keys()) if (!sources.has(key)) jobs.delete(key)
    if (sources.size === measured.size && [...sources].every(source => measured.has(source))) return

    // Limit concurrent decodes on large books. Text edits and repositioning
    // can reuse in-flight work without retaining removed images.
    let cancelled = false
    const pending = sources.values()
    const next = new Map<string, ArtScan>()
    async function worker() {
      for (const source of pending) {
        if (cancelled) return
        const job = jobs.get(source) ?? measureArtwork(source)
        jobs.set(source, job)
        next.set(source, await job)
      }
    }
    void Promise.all([worker(), worker(), worker()]).then(() => {
      if (!cancelled) setMeasured(next)
    })
    return () => { cancelled = true }
  }, [sections, measured])

  return useMemo(() => {
    const bounds = new Map<string, ArtBounds>()
    for (const section of sections) {
      const art = section.visual && measured.get(section.visual.artwork)
      if (art) bounds.set(section.id, artBoundsFor(art, section))
    }
    return bounds
  }, [sections, measured])
}
