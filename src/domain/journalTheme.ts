export type JournalTheme = {
  name: string
  paper: string
  ink: string
  accent: string
  muted: string
  headingStyle: 'serif' | 'sans' | 'hand'
  motif: 'postal' | 'botanical' | 'stars' | 'hearts' | 'plain'
  titleAlign: 'left' | 'center'
  dateStyle: 'tag' | 'plain'
}

const hex = /^#[0-9a-f]{6}$/i
const raster = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/i
export const artworkLimit = 3_000_000

export function isJournalArtwork(value: unknown): value is string {
  return typeof value === 'string' && value.length <= artworkLimit && raster.test(value)
}

export function isImageResponse(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 9_000_000 && raster.test(value)
}

export function isJournalTheme(value: unknown): value is JournalTheme {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const theme = value as Partial<JournalTheme>
  return typeof theme.name === 'string' && theme.name.trim().length > 0 && theme.name.length <= 50 &&
    [theme.paper, theme.ink, theme.accent, theme.muted].every(color => typeof color === 'string' && hex.test(color)) &&
    ['serif', 'sans', 'hand'].includes(theme.headingStyle ?? '') &&
    ['postal', 'botanical', 'stars', 'hearts', 'plain'].includes(theme.motif ?? '') &&
    ['left', 'center'].includes(theme.titleAlign ?? '') && ['tag', 'plain'].includes(theme.dateStyle ?? '')
}

export const sampleJournalTheme: JournalTheme = {
  name: '林间手账',
  paper: '#f2e9d7',
  ink: '#253f37',
  accent: '#65784e',
  muted: '#ddd4b3',
  headingStyle: 'serif',
  motif: 'botanical',
  titleAlign: 'left',
  dateStyle: 'tag',
}

const libraryKey = 'wejourney.journal-themes.v1'

export function readJournalThemes(): JournalTheme[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(libraryKey) ?? '[]')
    return Array.isArray(saved) ? saved.filter(isJournalTheme).slice(0, 32) : []
  } catch {
    return []
  }
}

export function saveJournalTheme(theme: JournalTheme) {
  const previous = readJournalThemes().filter(item => item.name !== theme.name)
  const next = [theme, ...previous].slice(0, 32)
  localStorage.setItem(libraryKey, JSON.stringify(next))
  return next
}
