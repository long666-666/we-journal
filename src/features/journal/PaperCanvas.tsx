import { useLayoutEffect, useRef, useState, type CSSProperties, type HTMLAttributes, type KeyboardEvent,
  type PointerEvent, type ReactNode } from 'react'
import { MoveDiagonal, X } from 'lucide-react'
import { createPortal } from 'react-dom'
import type { JournalTheme } from '../../domain/journalTheme'
import type { JournalDraft, PaperNote, PaperPlacement, PaperPlacements } from './draft'
import type { JournalPage } from './layout'
import { newNote, NoteComposer, type NoteTarget } from './PaperNotes'

export type PaperObject = {
  id: string
  label: string
  sectionId?: string
  noteId?: string
  removal?: 'accent' | 'closing' | 'story-note' | { entryId: string }
}

export interface PaperEditing {
  selection: PaperObject | null
  select: (object: PaperObject | null) => void
  place: (object: PaperObject, placement: PaperPlacement) => void
  remove: (object: PaperObject) => void
  writeNote: (target: NoteTarget) => void
}

const defaultPlacement: PaperPlacement = { x: 0, y: 0, scale: 1 }
const minScale = .35
const maxScale = 3

type Bind = (object: PaperObject, style?: CSSProperties) => HTMLAttributes<HTMLElement>
type Rect = { x: number; y: number; width: number; height: number }
type Gesture = {
  object: PaperObject
  placement: PaperPlacement
  frame: Rect
  paper: { width: number; height: number }
  start: { x: number; y: number }
  pointerId: number
  mode: 'move' | 'resize'
}

function paperBounds(paper: HTMLElement, target: HTMLElement) {
  const { left, top, width, height } = paper.getBoundingClientRect()
  const object = target.getBoundingClientRect()
  return {
    paper: { width, height },
    frame: { x: object.left - left, y: object.top - top, width: object.width, height: object.height },
  }
}

function clamp(value: number, minimum: number, maximum: number) {
  return Math.min(Math.max(minimum, maximum), Math.max(minimum, value))
}

function changedPlacement(
  { frame, paper, placement, mode }: Pick<Gesture, 'frame' | 'paper' | 'placement' | 'mode'>,
  dx: number, dy: number,
): PaperPlacement {
  const unit = paper.width / 100
  const inset = Math.min(5, unit)
  if (mode === 'move') {
    // Include the current placement in the range so an existing near-edge object can move inward.
    const x = clamp(dx, Math.min(0, inset - frame.x), Math.max(0, paper.width - frame.x - frame.width - inset))
    const y = clamp(dy, Math.min(0, inset - frame.y), Math.max(0, paper.height - frame.y - frame.height - inset))
    return { ...placement, x: placement.x + x / unit, y: placement.y + y / unit }
  }
  const diagonal = Math.max(1, frame.width ** 2 + frame.height ** 2)
  const factor = 1 + (frame.width * dx + frame.height * dy) / diagonal
  const available = Math.min(
    (paper.width - frame.x - inset) / Math.max(1, frame.width),
    (paper.height - frame.y - inset) / Math.max(1, frame.height),
  )
  const maximum = Math.min(maxScale, placement.scale * Math.max(1, available))
  return { ...placement, scale: clamp(placement.scale * factor, minScale, maximum) }
}

function isSamePlacement(a: PaperPlacement, b: PaperPlacement) {
  return Math.abs(a.x - b.x) < 1e-5 && Math.abs(a.y - b.y) < 1e-5 && Math.abs(a.scale - b.scale) < 1e-5
}

export function paperId(...parts: string[]) {
  return JSON.stringify(parts)
}

export function noteObject({ sectionId, note }: NoteTarget): PaperObject {
  return { id: paperId('personal-note', note.id), sectionId, label: '我的手记', noteId: note.id }
}

function luminance(hex: string) {
  const [red, green, blue] = [1, 3, 5].map(offset => {
    const value = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255
    return value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4
  })
  return .2126 * red + .7152 * green + .0722 * blue
}

function readableColor(color: string, background: number, fallback: string) {
  const foreground = luminance(color)
  const contrast = (Math.max(foreground, background) + .05) / (Math.min(foreground, background) + .05)
  return contrast >= 4.5 ? color : fallback
}

function themeProperties(theme: JournalTheme): CSSProperties {
  const background = luminance(theme.paper)
  const preferredInk = background > .179 ? '#000000' : '#ffffff'
  const ink = readableColor(theme.ink, background, preferredInk)
  return {
    '--theme-paper': theme.paper,
    '--theme-ink': ink,
    '--theme-accent': theme.accent,
    '--theme-accent-ink': readableColor(theme.accent, background, ink),
    '--theme-muted': theme.muted,
  } as CSSProperties
}

export function PaperCanvas({ label, variant, placements, editor, theme, children, paperStock, folio, content, coverNotes }: {
  label: string
  variant: 'cover' | 'story'
  placements?: PaperPlacements
  editor?: PaperEditing
  theme?: JournalTheme
  paperStock?: JournalDraft['paperStock']
  folio?: number
  content?: JournalPage
  coverNotes?: PaperNote[]
  children: (bind: Bind) => ReactNode
}) {
  const page = useRef<HTMLElement>(null)
  const gesture = useRef<Gesture | null>(null)
  const blank = useRef<{ pointerId: number; x: number; y: number } | null>(null)
  const [writing, setWriting] = useState<NoteTarget>()
  const notes: NoteTarget[] = content
    ? content.sections.flatMap(part => (part.notes ?? []).map(note => ({ note, sectionId: part.sectionId })))
    : (coverNotes ?? []).map(note => ({ note }))
  const [preview, setPreview] = useState<{ id: string; placement: PaperPlacement } | null>(null)
  const [outline, setOutline] = useState<Rect | null>(null)
  const selection = editor?.selection

  useLayoutEffect(() => {
    const paper = page.current
    const target = paper?.querySelector<HTMLElement>('[data-paper-selected]')
    if (!paper || !target) {
      setOutline(null)
      return
    }
    const read = () => setOutline(paperBounds(paper, target).frame)
    read()
    const observer = new ResizeObserver(read)
    observer.observe(paper)
    observer.observe(target)
    return () => observer.disconnect()
  }, [selection, preview, placements, children])

  function begin(event: PointerEvent<HTMLElement>, object: PaperObject, target: HTMLElement, mode: Gesture['mode']) {
    if (!editor || !page.current || event.button !== 0 || gesture.current) return
    event.stopPropagation()
    event.preventDefault()
    blank.current = null
    editor.select(object)
    target.focus({ preventScroll: true })
    gesture.current = {
      object, mode,
      placement: placements?.[object.id] ?? defaultPlacement,
      ...paperBounds(page.current, target),
      start: { x: event.clientX, y: event.clientY },
      pointerId: event.pointerId,
    }
    page.current.setPointerCapture(event.pointerId)
  }

  function move(event: PointerEvent<HTMLElement>, finish = false) {
    const action = gesture.current
    if (!action || action.pointerId !== event.pointerId) return
    const dx = event.clientX - action.start.x, dy = event.clientY - action.start.y
    const tap = action.mode === 'move' && action.object.noteId && Math.hypot(dx, dy) < 4
    const next = changedPlacement(action, dx, dy)
    if (finish) {
      gesture.current = null
      setPreview(null)
      if (tap) setWriting(notes.find(value => value.note.id === action.object.noteId))
      else if (!isSamePlacement(next, action.placement)) editor?.place(action.object, next)
    } else {
      setPreview({ id: action.object.id, placement: next })
    }
  }

  function cancel(event: PointerEvent<HTMLElement>) {
    if (blank.current?.pointerId === event.pointerId) blank.current = null
    if (gesture.current?.pointerId !== event.pointerId) return
    gesture.current = null
    setPreview(null)
  }

  function emptyPress(event: PointerEvent<HTMLElement>) {
    if (!event.isPrimary || event.button !== 0 || gesture.current ||
      (event.target as Element).closest('[data-paper-object],button,a,.journal-date,.journal-entries__page-number,.journal-cover__brand')) return
    editor?.select(null)
    blank.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY }
  }

  function release(event: PointerEvent<HTMLElement>) {
    const start = blank.current
    blank.current = null
    if (gesture.current) { move(event, true); return }
    if (page.current && start?.pointerId === event.pointerId &&
      Math.hypot(event.clientX - start.x, event.clientY - start.y) < 5) {
      setWriting(newNote(page.current, content, start.x, start.y))
    }
  }

  function resize(event: PointerEvent<HTMLButtonElement>) {
    const target = page.current?.querySelector<HTMLElement>('[data-paper-selected]')
    if (selection && target) begin(event, selection, target, 'resize')
  }

  function adjustByKeyboard(event: KeyboardEvent<HTMLElement>, object: PaperObject) {
    if (!editor || !page.current) return
    if (object.noteId && (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault()
      setWriting(notes.find(value => value.note.id === object.noteId))
      return
    }
    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault()
      editor.remove(object)
      return
    }
    if (event.key === 'Escape') {
      editor.select(null)
      return
    }
    if (event.metaKey || event.altKey || event.ctrlKey) return
    const movement = {
      ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1], '+': [1, 1], '=': [1, 1], '-': [-1, -1],
    } as Record<string, [number, number]>
    const direction = movement[event.key]
    if (!direction) return
    event.preventDefault()
    const placement = placements?.[object.id] ?? defaultPlacement
    const bounds = paperBounds(page.current, event.currentTarget)
    const step = bounds.paper.width * (event.shiftKey ? .025 : .0075)
    const mode = event.key.startsWith('Arrow') ? 'move' : 'resize'
    const next = changedPlacement({ ...bounds, placement, mode }, direction[0] * step, direction[1] * step)
    if (!isSamePlacement(next, placement)) editor.place(object, next)
  }

  function bind(object: PaperObject, style?: CSSProperties): HTMLAttributes<HTMLElement> {
    const placement = preview?.id === object.id ? preview.placement : placements?.[object.id]
    const visual = placement && !isSamePlacement(placement, defaultPlacement) ? {
      ...style, translate: `${placement.x}cqw ${placement.y}cqw`, scale: String(placement.scale), transformOrigin: 'top left',
    } : style
    const attributes: HTMLAttributes<HTMLElement> = { style: visual, hidden: placement?.hidden }
    if (!editor || placement?.hidden) return attributes
    return {
      ...attributes,
      tabIndex: 0,
      'aria-label': object.label,
      onFocus: (event) => {
        if (event.target === event.currentTarget) editor.select(object)
      },
      onPointerDown: (event) => begin(event, object, event.currentTarget, 'move'),
      onKeyDown: (event) => adjustByKeyboard(event, object),
      ...{ 'data-paper-object': '', 'data-paper-selected': selection?.id === object.id ? '' : undefined },
    }
  }

  return <>
    <article className={`journal-paper journal-paper--${variant}${editor ? ' journal-paper--editing' : ''}`} ref={page} aria-label={label}
      data-theme={theme?.motif} data-heading-style={theme?.headingStyle} data-title-align={theme?.titleAlign}
      data-stock={paperStock} data-folio={folio === undefined ? undefined : folio % 2 ? 'odd' : 'even'}
      data-date-style={theme?.dateStyle} style={theme ? themeProperties(theme) : undefined}
      tabIndex={editor ? 0 : undefined}
      aria-keyshortcuts={editor ? 'Enter' : undefined}
      onKeyDown={editor ? event => {
        if (event.key !== 'Enter' || event.target !== event.currentTarget) return
        event.preventDefault()
        const rect = event.currentTarget.getBoundingClientRect()
        setWriting(newNote(event.currentTarget, content, rect.left + rect.width * .1, rect.top + rect.height * .8))
      } : undefined}
      onPointerDown={editor ? emptyPress : undefined}
      onPointerMove={editor ? move : undefined}
      onPointerUp={editor ? release : undefined}
      onPointerCancel={editor ? cancel : undefined}
      onLostPointerCapture={editor ? cancel : undefined}>
      {children(bind)}
      {notes.map(target => {
        const { note } = target
        return <div key={note.id} className="journal-personal-note" data-personal-note={note.id} data-ink={note.ink}
          role={editor ? 'button' : 'note'}
          title={editor ? '点按修改手记，拖动调整位置' : undefined}
          {...bind(noteObject(target), { left: note.x + 'cqw', top: note.y + 'cqw', width: note.width + 'cqw' })}>
          {note.text}
        </div>
      })}
      {selection && outline && editor && (
        <div className="journal-paper-selection" style={{ left: outline.x, top: outline.y, width: outline.width, height: outline.height }}>
          <button type="button" className="journal-paper-selection__remove" aria-label={'删除' + selection.label}
            title="删除" onPointerDown={(event) => event.stopPropagation()} onClick={() => editor.remove(selection)}><X size={15} /></button>
          <button type="button" className="journal-paper-selection__resize" aria-label={'缩放' + selection.label}
            title="拖动缩放" onPointerDown={resize}><MoveDiagonal size={15} /></button>
        </div>
      )}
    </article>
    {editor && writing && page.current && createPortal(<NoteComposer target={writing} paper={page.current}
      scale={placements?.[noteObject(writing).id]?.scale ?? 1}
      onRemove={() => { editor.remove(noteObject(writing)); setWriting(undefined) }}
      onClose={() => setWriting(undefined)} onApply={value => { editor.writeNote(value); setWriting(undefined) }}/>, document.body)}
  </>
}
