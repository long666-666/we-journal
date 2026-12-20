import { useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { type ArtBounds, useArtBounds } from './artBounds'
import type { JournalSection } from './draft'
import './scene-crop.css'

type Frame = ArtBounds['crop']
type Props = {
  section: JournalSection
  bounds?: ArtBounds
  onChange: (crop: JournalSection['artCrop']) => void
}

const ratios = [['横幅', 3 / 2], ['方形', 1], ['竖幅', 4 / 5]] as const
const clamp = (n: number, size: number) => Math.min(1 - size, Math.max(0, n))

function resize(frame: Frame, sourceRatio: number, targetRatio: number, zoom: number): Frame {
  const width = Math.min(1, targetRatio / sourceRatio) / zoom
  const height = Math.min(1, sourceRatio / targetRatio) / zoom
  return { width, height,
    x: clamp(frame.x + (frame.width - width) / 2, width),
    y: clamp(frame.y + (frame.height - height) / 2, height) }
}

export function SceneCrop({ section, bounds, onChange }: Props) {
  const selection = useMemo(() => bounds ? [] : [section], [bounds, section])
  const local = useArtBounds(selection)
  const measured = bounds ?? local.get(section.id)
  if (!section.visual || !measured) return null
  return <CropControls key={section.id} source={section.visual.artwork}
    bounds={measured} value={section.artCrop} onChange={onChange} />
}

function CropControls({ source, bounds, value, onChange }: {
  source: string; bounds: ArtBounds; value: JournalSection['artCrop']; onChange: Props['onChange']
}) {
  const start = useRef<{ id: number; left: number; top: number; frame: Frame } | null>(null)
  const [preview, setPreview] = useState<Frame>()
  const frame = preview ?? bounds.crop
  const sourceRatio = bounds.ratio * bounds.crop.height / bounds.crop.width
  const zoom = 1 / Math.max(frame.width, frame.height)
  const maxZoom = Math.min(4, Math.floor(Math.min(frame.width, frame.height) * zoom * 20 * 100) / 100)
  const movable = frame.width < .99999 || frame.height < .99999
  const manual = value && value !== 'full'

  function move(event: PointerEvent<HTMLDivElement>, finish: boolean) {
    const drag = start.current
    if (!drag || drag.id !== event.pointerId) return
    const { width, height } = event.currentTarget.getBoundingClientRect()
    const next = { ...drag.frame,
      x: clamp(drag.frame.x + (event.clientX - drag.left) / width, drag.frame.width),
      y: clamp(drag.frame.y + (event.clientY - drag.top) / height, drag.frame.height) }
    if (!finish) return setPreview(next)
    // Keep dragging smooth on large journals. Only repaginate on release.
    start.current = null
    setPreview(undefined)
    if (drag.frame.x !== next.x || drag.frame.y !== next.y) onChange(next)
  }

  function nudge(event: KeyboardEvent<HTMLDivElement>) {
    const step = event.shiftKey ? .05 : .01
    const dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0
    const dy = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0
    if (!dx && !dy) return
    event.preventDefault()
    if (movable) onChange({ ...frame, x: clamp(frame.x + dx, frame.width), y: clamp(frame.y + dy, frame.height) })
  }

  return <div className="scene-crop" role="group" aria-label="插画取景">
    <div className="scene-crop__head">
      <strong>插画取景</strong>
      <button type="button" aria-pressed={value === undefined} onClick={() => onChange(undefined)}>自动</button>
      <button type="button" aria-pressed={value === 'full'} onClick={() => onChange('full')}>完整原图</button>
    </div>
    <div className="scene-crop__stage" data-movable={movable} tabIndex={movable ? 0 : -1} role="group"
      aria-label="取景框，可拖动或按方向键移动"
      style={{ width: 'min(100%, ' + 175 * sourceRatio + 'px)', aspectRatio: sourceRatio }}
      onKeyDown={nudge}
      onPointerDown={event => {
        if (!movable || event.button !== 0 || start.current) return
        event.currentTarget.setPointerCapture(event.pointerId)
        start.current = { id: event.pointerId, left: event.clientX, top: event.clientY, frame }
      }}
      onPointerMove={event => move(event, false)} onPointerUp={event => move(event, true)}
      onLostPointerCapture={event => {
        if (start.current?.id === event.pointerId) { start.current = null; setPreview(undefined) }
      }}>
      <img src={source} alt="插画原图与保留区域" draggable={false} />
      <span style={{ left: frame.x * 100 + '%', top: frame.y * 100 + '%',
        width: frame.width * 100 + '%', height: frame.height * 100 + '%' }} />
    </div>
    <div className="scene-crop__ratios">
      {ratios.map(([name, ratio]) => {
        const target = resize(frame, sourceRatio, ratio, 1)
        return <button type="button" key={name} disabled={Math.min(target.width, target.height) < .05}
          aria-pressed={Boolean(manual && Math.abs(bounds.ratio - ratio) < .001)}
          onClick={() => onChange(target)}>{name}</button>
      })}
    </div>
    <label>放大取景
      <input type="range" aria-label="放大取景" min="1" max={Math.max(1, maxZoom)} step=".01"
        value={zoom} disabled={maxZoom <= 1}
        onChange={event => onChange(resize(frame, sourceRatio, bounds.ratio, Number(event.target.value)))} />
      <output>{Math.round(zoom * 100)}%</output>
    </label>
    <p>{movable ? '拖动取景框或按方向键微调。' : '可选择画幅或放大后拖动取景。'}原图会保留。</p>
  </div>
}
