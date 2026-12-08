import type { JournalTheme } from '../../domain/journalTheme'
import { chapterArtId, type JournalDraft, type JournalEntry, type JournalSection, type StoryVisual } from './draft'

export const PAPER_METRICS = {
  columnWidth: 368,
  bodyFontSize: 21,
  lineHeight: 31,
  bodyHeight: 508,
  itemGap: 28,
  accentHeight: 114,
}

const bodyFace = '"Noto Serif SC", "Source Han Serif SC", "Songti SC", "STSong", "SimSun", serif'
const noLineStart = /^[，。！？、；：…）》】」』〕〉”’％,.!?:;%)]$/u
const noLineEnd = /^[（《【「『〔〈“‘(]$/u
const graphemes = new Intl.Segmenter('zh-CN', { granularity: 'grapheme' })

type EntryFlow = { kind: 'entry'; id: string; entry: JournalEntry; lines: string[]; continued: boolean }
type AccentFlow = { kind: 'accent'; id: string; accent: JournalSection['accent']; text: string }
export type JournalFlow = EntryFlow | AccentFlow
export interface JournalPage {
  id: string
  sectionId: string
  number: number
  title: string
  items: JournalFlow[]
  sourceIds: string[]
  startDate: string
  endDate: string
  closingNote?: string
  theme?: JournalTheme
  visual?: StoryVisual
}

// The illustration slots are 30 or 22 container-width units in the paper CSS.
// Pagination measures a reference paper that is 620 px wide.
const illustrationHeight: Record<StoryVisual['layout'], number> = {
  'illustration-top': 186,
  'illustration-bottom': 186,
  'illustration-margin': 137,
}

export function wrapJournalText(value: string, maxWidth: number, measure: (line: string) => number) {
  return value.split(/\r?\n/).flatMap((paragraph) => {
    const lines: string[] = []
    let current: string[] = []
    for (const { segment: character } of graphemes.segment(paragraph)) {
      if (current.length > 0 && measure(current.join('') + character) > maxWidth) {
        const carried: string[] = []
        if (noLineStart.test(character)) {
          while (current.length > 1 && noLineStart.test(current[current.length - 1])) carried.unshift(current.pop()!)
          if (current.length > 1) carried.unshift(current.pop()!)
        }
        if (current.length > 1 && noLineEnd.test(current[current.length - 1])) carried.unshift(current.pop()!)
        if (measure(carried.join('') + character) > maxWidth) {
          current.push(...carried)
          carried.length = 0
        }
        lines.push(current.join('').trimEnd())
        current = carried
      }
      if (current.length > 0 || character.trim()) current.push(character)
    }
    lines.push(current.join('').trimEnd())
    return lines
  })
}

function measureJournal() {
  const canvas = document.createElement('canvas')
  const context = canvas.getContext('2d')
  if (!context) return (line: string) => Array.from(line).length * PAPER_METRICS.bodyFontSize
  context.font = '500 ' + PAPER_METRICS.bodyFontSize + 'px ' + bodyFace
  return (line: string) => context.measureText(line).width
}

export function paginateDraft(draft: JournalDraft, demo = false): JournalPage[] {
  const pages: JournalPage[] = []
  const firstNumber = demo ? 9 : 2
  const measure = measureJournal()
  const { columnWidth, lineHeight, bodyHeight, itemGap, accentHeight } = PAPER_METRICS
  for (const [sectionIndex, section] of draft.sections.entries()) {
    const closing = sectionIndex === draft.sections.length - 1 ? draft.closingNote.trim() : ''
    const noteLines = closing ? wrapJournalText(closing, 500, measure).length : 0
    const bodyBudget = bodyHeight - Math.max(0, noteLines - 1) * 29
    const visual = draft.placements?.[chapterArtId(section.id)]?.hidden ? undefined : section.visual
    let items: JournalFlow[] = []
    let occupied = 0
    let part = 0
    function pageBudget() {
      return bodyBudget - (!part && visual ? illustrationHeight[visual.layout] + itemGap : 0)
    }
    function flush() {
      const entries = items.filter((item): item is EntryFlow => item.kind === 'entry')
      const dates = entries.map(({ entry }) => entry.date).filter(Boolean).sort()
      pages.push({
        id: section.id + '-' + part,
        sectionId: section.id,
        number: firstNumber + pages.length,
        title: part ? section.title + '（续）' : section.title,
        items,
        sourceIds: [...new Set(entries.flatMap(({ entry }) => entry.sourceIds ?? (entry.sourceId ? [entry.sourceId] : [])))],
        startDate: dates[0] ?? '',
        endDate: dates.at(-1) ?? '',
        theme: section.visual?.theme,
        visual: part === 0 ? visual : undefined,
      })
      items = []
      occupied = 0
      part += 1
    }

    function appendAccent() {
      if (occupied + itemGap + accentHeight > pageBudget() && items.length) flush()
      const gap = items.length ? itemGap : 0
      items.push({ kind: 'accent', id: section.id + '-accent', accent: section.accent, text: section.accentText })
      occupied += gap + accentHeight
    }

    for (const [entryIndex, entry] of section.entries.entries()) {
      const lines = wrapJournalText(entry.text, columnWidth - 3, measure)
      let offset = 0
      while (offset < lines.length) {
        let gap = items.length ? itemGap : 0
        let capacity = Math.floor((pageBudget() - occupied - gap) / lineHeight)
        if (items.length && (capacity < 2 || (lines.length - offset <= 5 && lines.length - offset > capacity))) {
          flush()
          gap = 0
          capacity = Math.floor(pageBudget() / lineHeight)
        }
        const visibleLines = lines.slice(offset, offset + Math.max(1, capacity))
        items.push({ kind: 'entry', id: entry.id + '-' + offset, entry, lines: visibleLines, continued: offset > 0 })
        occupied += gap + visibleLines.length * lineHeight
        offset += visibleLines.length
      }
      if (section.accent !== 'none' && section.accentAfter === entryIndex) {
        appendAccent()
      }
    }
    if (section.accent !== 'none' && (!section.entries.length || section.accentAfter >= section.entries.length)) appendAccent()
    if (items.length || !part) flush()
    if (closing) pages[pages.length - 1].closingNote = closing
  }
  return pages
}
