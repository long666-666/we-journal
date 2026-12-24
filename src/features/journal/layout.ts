import type { ArtBounds } from './artBounds'
import { chapterArtId, type Illustration, type JournalDraft, type JournalEntry, type JournalSection, type PaperNote, type PaperPlacement, type StoryVisual } from './draft'

// All geometry is in units of a 620-wide page. Reader, print and PNG share it.
export const PAPER_METRICS = { width: 620, columnWidth: 532, bodyHeight: 720 }
export const paperUnit = (value: number) => (value * 100 / PAPER_METRICS.width) + 'cqw'
const { columnWidth, bodyHeight } = PAPER_METRICS
const bodyFace = '"Journal WenKai", "KaiTi", "STKaiti", "Songti SC", serif'
const noLineStart = /^[，。！？、；：…）》】」』〕〉”’％,.!?:;%)]$/u
const noLineEnd = /^[（《【「『〔〈“‘(]$/u
const graphemes = new Intl.Segmenter('zh-CN', { granularity: 'grapheme' })
type Box = { x: number; y: number; width: number; height: number }
type Row = Box & { text: string; end: number }
type EntryFlow = { kind: 'entry'; id: string; entry: JournalEntry; rows: Row[]; continued: boolean; date: string; top: number; offset:number; fragment:string }
type AccentFlow = { kind: 'accent'; id: string; accent: JournalSection['accent']; text: string; box: Box }
type Artwork = Box & { bounds: ArtBounds; layout: 'wide' | 'left' | 'right' }
type Measure = (line: string, size: number) => number
export type JournalFlow = EntryFlow | AccentFlow

export interface JournalPageSection {
  id: string
  sectionId: string
  notes?: PaperNote[]
  title: string
  items: JournalFlow[]
  sourceIds: string[]
  startDate: string
  endDate: string
  continued: boolean
  note?: string
  visual?: StoryVisual
  artId?:string
  art?: Artwork
  height: number
  headingSize: number
  header: number
  noteBox?: Box
}
export interface JournalPage extends JournalPageSection {
  number: number
  paperStock: JournalDraft['paperStock']
  sections: JournalPageSection[]
  closingNote?: string
  closingHeight: number
  fontSize: number
  sectionGap: number
  used: number
}

function measureJournal(): Measure {
  const context = document.createElement('canvas').getContext('2d')
  if (!context) return (line, size) => Array.from(line).length * size
  let lastSize = 0
  const cache = new Map<string, number>()
  return (line, size) => {
    if (lastSize !== size) {
      lastSize = size
      context.font = '500 ' + size + 'px ' + bodyFace
    }
    const key = size + ':' + line
    const known = cache.get(key)
    if (known !== undefined) return known
    const width = context.measureText(line).width
    if (cache.size < 8000) cache.set(key, width)
    return width
  }
}

// Ask for a fresh rectangle at every line, including after a manual line break.
// Keep UTF-16 offsets so a continuation can reflow to full width without losing text.
function wrap(value: string, boxAt: (index: number) => Box, measure: (line: string) => number) {
  const rows: Row[] = []
  let start = 0
  for (const paragraph of value.split('\n')) {
    const firstRow = rows.length
    let current: string[] = []
    let box = boxAt(rows.length)
    const push = () => {
      const text = current.join('')
      start += text.length
      rows.push({ ...box, text: text.replace(/\r$/, ''), end: start })
    }
    for (const { segment: character } of graphemes.segment(paragraph)) {
      if (current.length && measure(current.join('') + character) > box.width - 3) {
        const carried: string[] = []
        if (noLineStart.test(character)) {
          while (current.length > 1 && noLineStart.test(current.at(-1)!)) carried.unshift(current.pop()!)
          if (current.length > 1) carried.unshift(current.pop()!)
        }
        if (current.length > 1 && noLineEnd.test(current.at(-1)!)) carried.unshift(current.pop()!)
        push()
        box = boxAt(rows.length)
        current = carried
      }
      current.push(character)
    }
    push()
    // Avoid leaving one character and a full stop on their own line.
    if (rows.length > firstRow + 1) {
      const last = rows.at(-1)!
      const previous = rows.at(-2)!
      if (last.text && last.text.length < 4) {
        const chars = Array.from(graphemes.segment(previous.text), item => item.segment)
        let take = 5 - last.text.length
        while (take < chars.length && (noLineStart.test(chars.at(-take)!) || noLineEnd.test(chars.at(-take - 1)!))) take++
        const tail = chars.slice(-take).join('')
        if (chars.length - take >= 5 && measure(tail + last.text) <= last.width - 3) {
          previous.text = previous.text.slice(0, -tail.length)
          previous.end -= tail.length
          last.text = tail + last.text
        }
      }
    }
    if (start < value.length) rows[rows.length - 1].end = ++start
  }
  return rows
}

type Block = { entry: JournalEntry; offset: number; text: string; accent: boolean }
type Piece = {
  section: JournalSection; part: number; blocks: Block[]; note?: string; closing?: string
  layer?: Illustration
  visual?: StoryVisual; bounds?: ArtBounds; placement?: PaperPlacement; variant: number
}
function dimensions(level: number) {
  return {
    fontSize: 21 + level * 1.5, line: 32 + level * 3, gap: 10 + level * 3,
    header: 99 + level * 9, sectionGap: 26 + level * 4,
  }
}
const fallbackBounds: ArtBounds = { ratio: 1, cutout: false, crop: { x: 0, y: 0, width: 1, height: 1 } }

function placeArt(piece: Piece, level: number, leadHeight: number) {
  if (!piece.visual) return
  const bounds = piece.bounds ?? fallbackBounds
  const { ratio, cutout } = bounds
  const { visual, section, placement } = piece
  const { header, line } = dimensions(level)
  const artLayout=(piece.layer??section).artLayout
  const explicit = artLayout && artLayout !== 'auto' ? artLayout : undefined
  const wide = ratio >= 1.28 || (!visual.kind && visual.layout !== 'illustration-margin')
  const layout = explicit ?? (wide ? 'wide' : (piece.variant % 2 ? 'left' : 'right'))
  const inset = cutout ? 0 : 16
  const maxWidth = layout === 'wide' ? 386 + level * 30 : 195 + level * 16
  const maxHeight = layout === 'wide' ? 202 + level * 35 : 206 + level * 23
  const base = placement?.frame
  const preferred = base?.width ?? Math.min(maxWidth, (maxHeight - inset) * ratio + inset)
  const belowLead = visual.kind ? piece.blocks.length > 1 || piece.variant % 2 === 1 : visual.layout === 'illustration-bottom'
  const intro = layout === 'wide'
    ? (belowLead && leadHeight <= line * 5 ? leadHeight : 0)
    : (visual.kind && visual.objectPlacement === 'inline' && leadHeight > line ? line : 0)
  const scale = placement?.scale ?? 1
  const dx = (placement?.x ?? 0) * 6.2
  const dy = (placement?.y ?? 0) * 6.2
  const maxBottom = placement ? bodyHeight - 88 : bodyHeight - 14
  const width = Math.min(preferred, (columnWidth + 28) / scale,
    ((maxBottom - header - 14) / scale - inset) * ratio + inset)
  const height = (width - inset) / ratio + inset
  const preferredX = base?.x ?? (layout === 'wide' ? (columnWidth - width) / 2 : layout === 'left' ? 4 : columnWidth - width - 4)
  const preferredY = base?.y ?? header + intro + (layout === 'wide' ? 19 : cutout ? 6 : 14)
  const x = Math.min(columnWidth + 14 - width * scale, Math.max(-14, preferredX + dx)) - dx
  const y = Math.min(maxBottom - height * scale, Math.max(header, preferredY + dy)) - dy
  // The canvas applies the user's transform. Only the exclusion box uses final coordinates.
  const box: Artwork = { x, y, width, height, bounds, layout }
  const left = x + dx
  const top = y + dy
  return { box, left: left - 18, right: left + width * scale + 18,
    top: top - (layout === 'wide' ? 18 : cutout ? 6 : 14), bottom: top + height * scale + 15 }
}

function compose(piece: Piece, level: number, measure: Measure): JournalPageSection {
  const { section, part, blocks, visual, note } = piece
  const { line, header, gap, fontSize } = dimensions(level)
  const dates = blocks.map(block => block.entry.date).filter(Boolean).sort()
  const startDate = dates[0] ?? ''
  const endDate = dates.at(-1) ?? ''
  const title = (section.title || '未命名章节') + (part ? '（续）' : '')
  const headingSize = Math.min(35 + 2.5 * level, 516 / Math.max(1, Array.from(title).length))
  const lead = blocks[0]
  const leadHeight = !visual || !lead || lead.accent ? 0 : line * wrap(lead.text, index => ({
    x: 0, y: 0, width: columnWidth - (!index && startDate !== endDate && lead.entry.date ? 73 : 0), height: line,
  }), value => measure(value, fontSize)).length
  const art = placeArt(piece, level, leadHeight)
  const items: JournalFlow[] = []
  let y = header

  function space(height: number, minWidth: number): Box {
    if (art && y < art.bottom && y + height > art.top) {
      const left = Math.max(0, art.left)
      const right = Math.max(0, columnWidth - art.right)
      if (Math.max(left, right) >= minWidth) {
        return { x: left >= right ? 0 : art.right, y, width: Math.min(columnWidth, Math.max(left, right)), height }
      }
      y = art.bottom
    }
    return { x: 0, y, width: columnWidth, height }
  }

  function insertAccent() {
    const text = section.accentText.trim()
    const size = section.accent === 'quote' ? 23 : 19
    const printed = section.accent === 'quote' ? '「' + text + '」' : text.replaceAll('｜', ' · ')
    const width = Math.min(columnWidth - 8, Math.max(184, measure(printed, size) + 76))
    const rows = Math.ceil((measure(printed, size) + 8) / (width - 58))
    const height = Math.max(54, 26 + rows * 29)
    const available = space(height, width)
    const x = available.x + Math.max(0, (available.width - width) * .46)
    items.push({ kind: 'accent', id: section.id + '-accent', text, accent: section.accent, box: { x, y, width, height } })
    y += height
  }

  for (const [index, { entry, offset, text, accent }] of blocks.entries()) {
    if (index) y += gap
    const showDate = startDate !== endDate && entry.date && entry.date !== blocks[index - 1]?.entry.date && !offset
    const date = showDate ? entry.date.slice(5).replace('-', '.') : ''
    const rows = wrap(text, row => {
      const prefix = !row && date ? 73 : 0
      const box = space(line, fontSize * 5.5 + prefix)
      y += line
      return { ...box, x: box.x + prefix, width: box.width - prefix }
    }, value => measure(value, fontSize))
    items.push({ kind: 'entry', id: entry.id + '-' + offset, entry, rows, continued: offset > 0, date, top: rows[0].y,offset,fragment:text })
    if (accent) {
      y += gap
      insertAccent()
    }
  }
  if (!blocks.length) {
    if (!section.entries.length && section.accent !== 'none' && section.accentText.trim()) insertAccent()
    else y += line
  }
  y = Math.max(y, art?.bottom ?? 0)
  let noteBox: Box | undefined
  if (note) {
    y += gap
    const height = 14 + 25 * Math.max(1, Math.ceil(measure(note, 18) / (columnWidth - 54)))
    noteBox = { x: 0, y, width: columnWidth, height }
    y += height
  }
  return {
    id: section.id + '-' + part, sectionId: section.id, title, items,
    sourceIds: [...new Set(blocks.flatMap(({ entry }) => [
      ...(entry.sourceIds ?? []), ...(entry.sourceId ? [entry.sourceId] : []),
    ]))],
    startDate, endDate, continued: part > 0, note, visual, art: art?.box, artId:piece.layer?.id,
    height: y, header, headingSize, noteBox,
  }
}

// Split only at measured row boundaries. Leave the insert with the last line of
// its paragraph and the commentary on the final fragment of the story.
function splitPiece(piece: Piece, composed: JournalPageSection, measure: Measure): [Piece, Piece] | undefined {
  const flows = composed.items.filter((flow): flow is EntryFlow => flow.kind === 'entry')
  for (let i = flows.length - 1; i >= 0; i--) {
    const { rows } = flows[i]
    const block = piece.blocks[i]
    const last = i === flows.length - 1
    let count = rows.filter(row => row.y + row.height <= bodyHeight).length
    if (last || count < rows.length) count = Math.min(count, rows.length - 2)
    while (count > 0 && (count > 1 || count === rows.length || !i)) {
      const whole = count === rows.length
      const end = rows[count - 1].end
      const opening = { ...piece, note: undefined, closing: undefined, blocks: [
        ...piece.blocks.slice(0, i), whole ? block : { ...block, text: block.text.slice(0, end).replace(/\n$/, ''), accent: false },
      ] }
      if (compose(opening, 0, measure).height <= bodyHeight) {
        const rest = piece.blocks.slice(i + 1)
        if (!whole) rest.unshift({ ...block, offset: block.offset + end, text: block.text.slice(end) })
        return [opening, { ...piece, part: piece.part + 1, layer:undefined, visual: undefined, blocks: rest }]
      }
      count = Math.min(count - 1, rows.length - 2)
    }
  }
  // A user may have enlarged an illustration until it fills an entire page.
  if (piece.visual) return [{ ...piece, blocks: [], note: undefined, closing: undefined },
    { ...piece, part: piece.part + 1, layer:undefined, visual: undefined, blocks: piece.blocks }]
}

// Each continuation drawing stays attached to the first visible text that
// was selected. Re-find its excerpt after an edit before using the old offset.
function fragments(section:JournalSection){
  const groups:{layer:Illustration;blocks:Block[]}[]=[{layer:section,blocks:[]}]
  const accentIndex=Math.max(0,Math.min(section.accentAfter,section.entries.length-1))
  for(const [index,entry] of section.entries.entries()){
    const starts=(section.pageArt??[]).filter(a=>a.entryId===entry.id&&(a.visualStored||a.visual||a.history?.length)).map(layer=>{
      let offset=layer.offset
      if(layer.anchor&&!entry.text.startsWith(layer.anchor,offset)){
        const before=entry.text.lastIndexOf(layer.anchor,offset)
        const after=entry.text.indexOf(layer.anchor,offset)
        if(before>=0||after>=0)offset=before<0?after:after<0||offset-before<=after-offset?before:after
      }
      offset=Math.min(offset,entry.text.length)
      if(offset&&/[\uDC00-\uDFFF]/.test(entry.text[offset]??''))offset--
      return {offset,layer}
    }).sort((a,b)=>a.offset-b.offset)
    let offset=0
    for(const start of starts){
      if(start.offset>offset)groups.at(-1)!.blocks.push({entry,offset,text:entry.text.slice(offset,start.offset),accent:false})
      groups.push({layer:start.layer,blocks:[]})
      offset=start.offset
    }
    groups.at(-1)!.blocks.push({entry,offset,text:entry.text.slice(offset),accent:index===accentIndex&&section.accent!=='none'&&!!section.accentText.trim()})
  }
  return groups.filter(g=>g.blocks.length||g.layer.visual||!section.entries.length)
}

function attachNotes(sections: JournalSection[], pages: JournalPage[]) {
  if (!sections.some(section => section.notes?.length)) return
  const parts = new Map<string, JournalPageSection[]>()
  for (const page of pages) for (const part of page.sections) {
    const matches = parts.get(part.sectionId) ?? []
    matches.push(part)
    parts.set(part.sectionId, matches)
  }
  for (const section of sections) {
    const fragments = parts.get(section.id)
    if (!section.notes?.length || !fragments?.length) continue
    for (const note of section.notes) {
      const anchor = note.anchor
      const entry = section.entries.find(item => item.id === anchor?.entryId)
      let target: JournalPageSection | undefined
      if (anchor && entry) {
        let offset = anchor.offset
        if (anchor.excerpt && !entry.text.startsWith(anchor.excerpt, offset)) {
          const prev = entry.text.lastIndexOf(anchor.excerpt, offset)
          const next = entry.text.indexOf(anchor.excerpt, offset)
          if (prev >= 0 || next >= 0) offset = prev < 0 ? next : next < 0 || offset - prev <= next - offset ? prev : next
        }
        offset = Math.min(offset, Math.max(0, entry.text.length - 1))
        target = fragments.find(part => part.items.some(row => row.kind === 'entry' && row.entry.id === entry.id &&
          row.offset <= offset && offset < row.offset + Math.max(1, row.fragment.length)))
      }
      target ??= fragments.find(part => part.id === anchor?.partId) ?? fragments.at(-1)!
      target.notes ??= []
      target.notes.push(note)
    }
  }
}

export function paginateDraft(draft: JournalDraft, demo = false, bounds?: ReadonlyMap<string, ArtBounds>): JournalPage[] {
  const pages: JournalPage[] = []
  const measure = measureJournal()
  const firstNumber = demo ? 9 : 2
  let pending: Piece[] = []
  let used = 0
  const closingSize = (value?: string) => value ? 18 + 26 * value.split('\n').reduce((total, line) =>
    total + Math.max(1, Math.ceil(measure(line, 19) / (columnWidth - 48))), 0) : 0

  function flush() {
    if (!pending.length) return
    const closingNote = pending.at(-1)?.closing
    const closingHeight = closingSize(closingNote)
    // Keep short stories together first, then spend available space on type
    // and illustration scale. Expanding a page can never create a new page.
    for (let level = 4; level >= 0; level--) {
      const { fontSize, sectionGap } = dimensions(level)
      const sections = pending.map(piece => compose(piece, level, measure))
      const total = sections.reduce((sum, part) => sum + part.height, closingHeight) + (sections.length - 1) * sectionGap
      if (total > bodyHeight && level) continue
      const dates = sections.flatMap(section => [section.startDate, section.endDate]).filter(Boolean).sort()
      pages.push({
        ...sections[0], number: firstNumber + pages.length, sections, closingNote, closingHeight, paperStock: draft.paperStock,
        fontSize, sectionGap, used: total,
        items: sections.flatMap(section => section.items),
        sourceIds: [...new Set(sections.flatMap(section => section.sourceIds))],
        startDate: dates[0] ?? '', endDate: dates.at(-1) ?? '',
      })
      break
    }
    pending = []
    used = 0
  }

  for (const [index, section] of draft.sections.entries()) {
    const isLast = index === draft.sections.length - 1
    const groups=fragments(section)
    let partNumber=0
    for(const [groupIndex,{layer,blocks}] of groups.entries()){
      if(groupIndex)flush()
      const final=groupIndex===groups.length-1
      const placement = draft.placements?.[chapterArtId(layer.id)]
      let piece: Piece = {
        section, part: partNumber, layer, variant: index+groupIndex, placement, bounds: bounds?.get(layer.id),
        visual: placement?.hidden ? undefined : layer.visual,
        note: !final||draft.placements?.[JSON.stringify(['story-note', section.id])]?.hidden ? undefined : section.note?.trim().replace(/\s*\n\s*/g, ' '),
        closing: final&&isLast && !draft.placements?.[JSON.stringify(['closing'])]?.hidden ? draft.closingNote.trim().replace(/\s*\n\s*/g, ' ') : '',
        blocks,
      }
      for (;;) {
        const compact = compose(piece, 0, measure)
        const size = compact.height + closingSize(piece.closing)
        if (pending.length && used + dimensions(0).sectionGap + size > bodyHeight) flush()
        const split = size > bodyHeight && piece.blocks.length ? splitPiece(piece, compact, measure) : undefined
        if (!split) {
          used += (pending.length ? dimensions(0).sectionGap : 0) + size
          pending.push(piece)
          break
        }
        const [opening, rest] = split
        pending.push(opening)
        flush()
        piece = rest
      }
      partNumber=piece.part+1
    }
  }
  flush()
  attachNotes(draft.sections, pages)
  return pages
}
