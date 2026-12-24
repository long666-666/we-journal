import { useEffect, useRef, useState } from 'react'
import { Check, X } from 'lucide-react'
import type { PaperNote } from './draft'
import type { JournalPage } from './layout'
import './paper-notes.css'

export type NoteTarget = { sectionId?: string; note: PaperNote }
type Rect = { x: number; y: number; width: number; height: number }
type Point = Pick<Rect, 'x' | 'y'>
const inkLabels = { blue: '蓝墨水', rust: '砖红', green: '松绿', graphite: '铅笔灰' } as const
const inkChoices = Object.keys(inkLabels) as PaperNote['ink'][]

function positionOnPaper(paper: HTMLElement, rect: DOMRect): Rect {
  const base = paper.getBoundingClientRect()
  const unit = base.width / 100
  return { x: (rect.left - base.left) / unit, y: (rect.top - base.top) / unit, width: rect.width / unit, height: rect.height / unit }
}

function nearest(nodes: NodeListOf<HTMLElement>, clientY: number) {
  const distance = (node: HTMLElement) => {
    const box = node.getBoundingClientRect()
    return Math.max(0, clientY - box.bottom, box.top - clientY)
  }
  return Array.from(nodes).sort((a,b) => distance(a) - distance(b))[0]
}

export function newNote(paper: HTMLElement, page: JournalPage | undefined, clientX: number, clientY: number): NoteTarget {
  const rect = paper.getBoundingClientRect()
  const unit = rect.width / 100
  const section = nearest(paper.querySelectorAll<HTMLElement>('[data-section-id]'), clientY)
  const part = page?.sections.find(item => item.sectionId === section?.dataset.sectionId)
  const fragment = section && nearest(section.querySelectorAll<HTMLElement>('[data-entry-fragment]'), clientY)
  const row = part?.items.find(item => item.kind === 'entry' && item.id === fragment?.dataset.entryFragment)
  const item = row?.kind === 'entry' ? row : undefined
  return {
    sectionId: part?.sectionId,
    note: {
      id: crypto.randomUUID(), text: '', ink: 'blue', width: 44,
      x: (clientX - rect.left) / unit, y: (clientY - rect.top) / unit,
      anchor: part && { partId: part.id, entryId: item?.entry.id, offset: item?.offset ?? 0, excerpt: item?.fragment.slice(0,36) ?? '' },
    },
  }
}

// Only count the ink on a line, not the invisible box that extends to the edge
// of a paragraph. The measured image also includes a tilted photo and its tape.
function occupiedSpace(paper: HTMLElement, ignore: string) {
  const selectors = [
    '.journal-entries__header h2', '.journal-entries__meta > *', '.journal-stamp',
    '.journal-entries__entry p span > i', '.journal-entries__date', '.journal-photo', '.journal-photo i',
    '.journal-entries__accent', '.journal-entries__note', '.journal-entries__closing', '.journal-entries__page-number',
    '.journal-cover__brand', '.journal-cover__stamp', '.journal-cover__title', '.journal-cover__postcard',
    '.journal-paper__bottom', '[data-personal-note]',
  ]
  return Array.from(paper.querySelectorAll<HTMLElement>(selectors.join(','))).flatMap(element => {
    if (element.dataset.personalNote === ignore) return []
    const box = element.getBoundingClientRect()
    return box.width && box.height ? [positionOnPaper(paper, box)] : []
  })
}

const clamp = (n: number, max: number) => Math.max(2, Math.min(n, max - 2))

function nearestSpace(desired: Point, width: number, height: number, obstacles: Rect[]) {
  const maxX = 100 - width
  const maxY = 100 * 4 / 3 - height
  if (maxX < 4 || maxY < 4) return
  const left = clamp(desired.x, maxX), top = clamp(desired.y, maxY)
  const xCandidates = new Set([left, 2, maxX - 2]), yCandidates = new Set([top, 2, maxY - 2])
  const margin = .72
  for (const box of obstacles) {
    xCandidates.add(clamp(box.x - margin - width, maxX))
    xCandidates.add(clamp(box.x + box.width + margin, maxX))
    yCandidates.add(clamp(box.y - margin - height, maxY))
    yCandidates.add(clamp(box.y + box.height + margin, maxY))
  }
  let best: (Point & { distance: number }) | undefined
  for (const y of yCandidates) for (const x of xCandidates) {
    const distance = Math.hypot(x - left, y - top)
    if (best && distance >= best.distance) continue
    if (obstacles.some(box => x < box.x + box.width + .7 && x + width + .7 > box.x &&
      y < box.y + box.height + .7 && y + height + .7 > box.y)) continue
    best = { x, y, distance }
    if (distance === 0) return best
  }
  return best
}

// Measure this page's actual typeface and shrink the line width to use nearby
// negative space. A placement is persisted once, so print and PNG agree.
function fitNote(paper: HTMLElement, note: PaperNote, scale: number, manual: boolean) {
  const unit = paper.getBoundingClientRect().width / 100
  const current = Array.from(paper.querySelectorAll<HTMLElement>('[data-personal-note]'))
    .find(node => node.dataset.personalNote === note.id)
  const desired = current ? positionOnPaper(paper, current.getBoundingClientRect()) : note
  const occupied = occupiedSpace(paper, note.id)
  const probe = document.createElement('div')
  probe.className = 'journal-personal-note'
  probe.style.cssText = 'visibility:hidden;left:0;top:0;width:max-content;pointer-events:none'
  probe.textContent = note.text
  paper.append(probe)
  try {
    let best: (Point & { width: number; distance: number }) | undefined
    for (const maxWidth of new Set([Math.max(28, note.width), 44, 60, 76, 90, 33, 22, 14])) {
      probe.style.maxWidth = Math.min(94 / scale, maxWidth) + 'cqw'
      const rect = probe.getBoundingClientRect()
      const width = Math.min(95 / scale, rect.width / unit + .6)
      const height = (rect.height / unit + .4) * scale
      if (height > 128) continue
      if (manual) return { ...note, x: clamp(desired.x, 100 - width * scale), y: clamp(desired.y, 100 * 4 / 3 - height), width }
      const position = nearestSpace(desired, width * scale, height, occupied)
      if (!position) continue
      if (!best || position.distance < best.distance) best = { ...position, width }
      if (position.distance < .5) break
    }
    return best && { ...note, x: best.x, y: best.y, width: best.width }
  } finally { probe.remove() }
}

export function NoteComposer({ target, paper, scale, onApply, onClose, onRemove }: {
  target: NoteTarget; paper: HTMLElement; scale: number; onApply: (value: NoteTarget) => void; onClose: () => void; onRemove: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  const [text, setText] = useState(target.note.text)
  const [ink, setInk] = useState(target.note.ink)
  const [warning, setWarning] = useState<'busy' | 'long'>()
  const existing = !!target.note.text
  useEffect(() => {
    const el = dialog.current!
    el.showModal()
    field.current?.focus()
    return () => el.close()
  }, [])
  function apply(manual = false) {
    if (!text.trim()) return
    const note = fitNote(paper, { ...target.note, text: text.trim(), ink }, scale, manual)
    if (!note) { setWarning(manual ? 'long' : 'busy'); return }
    onApply({ ...target, note })
  }
  return <dialog ref={dialog} className="wj-action journal-note-dialog" aria-label="我的手记"
    onCancel={event => { event.preventDefault(); onClose() }}>
    <header><h2>{existing ? '修改手记' : '留一笔手记'}</h2>
      <button type="button" className="wj-icon" aria-label="关闭手记" onClick={onClose}><X size={19}/></button>
    </header>
    <textarea ref={field} aria-label="手记内容" placeholder="现在再想起这件事，我……" rows={4}
      data-ink={ink} value={text} onChange={event => { setText(event.target.value); setWarning(undefined) }}
      onKeyDown={event => { if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && !event.nativeEvent.isComposing) {
        event.preventDefault(); apply()
      } }}/>
    <div role="group" aria-label="手记墨色" className="journal-note-inks">
      {inkChoices.map(value => <button type="button" key={value} data-ink={value} title={inkLabels[value]}
        aria-pressed={ink === value} aria-label={inkLabels[value]} onClick={() => setInk(value)}>
        {ink === value && <Check size={15}/>}</button>)}
      <span>{inkLabels[ink]}</span>
    </div>
    <p>手记会和这一页一起导出。放到纸上后可拖动、缩放，最后点回忆册的「保存」。</p>
    {warning && <p role="alert">{warning === 'busy' ? '这页的留白不够。可以少写几句，或按原位置放置后手动调整，避免盖住正文。' :
      '这段文字超出一页的高度，请分成几条手记。'}</p>}
    <footer>
      {existing && <button type="button" className="button journal-note-delete" onClick={onRemove}>删除手记</button>}
      <button type="button" className="button" onClick={onClose}>取消</button>
      {warning === 'busy' && <button type="button" className="button" onClick={() => apply(true)}>按原位置放置</button>}
      <button type="button" className="button accent-button" disabled={!text.trim()} onClick={() => apply()}>
        {existing ? '更新手记' : '放到纸上'}
      </button>
    </footer>
  </dialog>
}
