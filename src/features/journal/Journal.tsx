import { useEffect, useMemo, useRef, useState, type HTMLAttributes, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { formatDay } from '../../domain/archive'
import { analysisMessages, AnalysisError, messagePayload, requestContactAnalysis, reuseContactAnalysis, type ContactAnalysis } from '../../domain/contactEvents'
import type { Contact, Message } from '../../domain/types'
import { isJournalTheme, type JournalTheme } from '../../domain/journalTheme'
import { setWorkflowStep, startWorkflow, updateWorkflow } from '../../domain/workflowLog'
import {
  chapterArtId, createJournalDraft, isJournalDraft, journalKey, readJournalDraft,
  type JournalAccent, type JournalDraft, type JournalEntry, type JournalSection, type PaperPlacement,
} from './draft'
import { paginateDraft, type JournalFlow, type JournalPage } from './layout'
import { PaperCanvas, paperId, type PaperEditing, type PaperObject } from './PaperCanvas'
import JournalDesign from './JournalDesign'
import { runStoryVisual, skipVisualSteps } from './storyVisualWorkflow'
import './journal.css'

interface JournalProps {
  contact: Contact
  messages: Message[]
  onOpenChat: (contactId: string, messageId: string) => void
  demo?: boolean
  analysis?: ContactAnalysis
  analysisBusy?: boolean
  eventId?: string
  onAnalysis?: (result: ContactAnalysis) => boolean
}

const accentLabels: Record<JournalAccent, string> = {
  none: '无', quote: '邮票摘句', ticket: '车票', receipt: '小票',
}

type DraftRange = { start: string; end: string }
const generationPresets = [
  { label: '最近 30 天', days: 30 }, { label: '最近 90 天', days: 90 }, { label: '全部日期', days: 0 },
] as const
const dayLengthMs = 86_400_000

function rangeForDays(available: DraftRange, days: number): DraftRange {
  if (!days || !available.end) return available
  const start = new Date(Date.parse(available.end) - (days - 1) * dayLengthMs).toISOString().slice(0, 10)
  return { start: start < available.start ? available.start : start, end: available.end }
}

function useSinglePage() {
  const read = () => window.matchMedia('(max-width: 960px)').matches
  const [single, setSingle] = useState(read)
  useEffect(() => {
    const media = window.matchMedia('(max-width: 960px)')
    const update = () => setSingle(media.matches)
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [])
  return single
}

function rangeText(first: string, last: string) {
  if (!first) return ''
  const from = first.slice(0, 7).replace('-', '.')
  const to = last.slice(0, 7).replace('-', '.')
  return from === to ? from : from + ' — ' + to
}

function readPagePosition(positionKey: string) {
  try {
    const value = Number(sessionStorage.getItem(positionKey))
    return Number.isSafeInteger(value) && value >= 0 ? value : 0
  } catch {
    return 0
  }
}

function formatSourceTime(at: string) {
  return formatDay(at).replaceAll('-', '.') + '　' + at.slice(11, 16)
}

function BookmarkIcon({ name }: { name: 'link' | 'edit' | 'upload' }) {
  return (
    <svg className="journal-icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round">
      {name === 'link' && <><path d="M10 14a4 4 0 0 0 5.7 0l4.2-4.2a4 4 0 0 0-5.7-5.7l-2.4 2.4"/><path d="M14 10a4 4 0 0 0-5.7 0l-4.2 4.2a4 4 0 0 0 5.7 5.7l2.4-2.4"/></>}
      {name === 'edit' && <><path d="m14 5 5 5M4 20l4.7-1.2L20 7.5l-3.5-3.6L5.2 15.3z"/><path d="M12 20h8"/></>}
      {name === 'upload' && <><path d="M12 15V3m-4 4 4-4 4 4"/><path d="M5 12v8h14v-8"/></>}
    </svg>
  )
}

function CoverPage({ draft, demo, editor }: { draft: JournalDraft; demo: boolean; editor?: PaperEditing }) {
  const title = draft.coverTitle || '回忆册'
  const titleSize = Math.min(18, 90 / Array.from(title).length)
  return (
    <PaperCanvas label="回忆册章扉" variant="cover" placements={draft.placements} editor={editor} theme={draft.theme}>{(bind) => <>
      <div className="journal-cover__brand">wejourney</div>
      {demo && (
        <div className="journal-cover__stamp" {...bind({ id: paperId('cover', 'stamp'), label: '章扉邮戳' })} aria-hidden={editor ? undefined : true}>
          <div className="journal-cover__stamp-art" />
          <div className="journal-cover__postmark"><span>青岛</span><i /><i /><i /></div>
        </div>
      )}
      <h2 className="journal-cover__title" {...bind({ id: paperId('cover', 'title'), label: '章扉标题' }, { fontSize: titleSize + 'cqw' })}>{title}</h2>
      <figure className="journal-cover__postcard" {...bind({ id: paperId('cover', 'art'), label: draft.artwork ? '章扉插画' : demo ? '章扉明信片' : '章扉信封' })}>
        {draft.artwork ? <img className="journal-cover__generated-art" src={draft.artwork} alt="生成的章扉插画" draggable={false} /> : demo ?
          <div className="journal-cover__art" role="img" aria-label="丝网印刷风格的青岛海岸明信片" /> :
          <div className="journal-cover__envelope" aria-hidden="true"><div className="journal-cover__monogram">{draft.title.slice(0, 1)}</div></div>
        }
        {draft.coverCaption && <figcaption>{draft.coverCaption}</figcaption>}
      </figure>
      <div className="journal-paper__bottom"><span>{demo ? '08' : '01'}</span></div>
    </>}</PaperCanvas>
  )
}

function JournalAccentView({ item, attributes }: {
  item: Extract<JournalFlow, { kind: 'accent' }>
  attributes: HTMLAttributes<HTMLElement>
}) {
  const [label, ...tails] = item.text.split('｜').map((part) => part.trim())
  if (item.accent === 'ticket') {
    return (
      <aside className="journal-insert journal-insert--ticket" aria-label="车票插页" {...attributes}>
        <div className="journal-insert__art" aria-hidden="true"><i /></div>
        <strong style={{ fontSize: Math.min(7.3, 44 / Math.max(1, Array.from(label).length)) + 'cqw' }}>{label}</strong>
        {tails.length > 0 && <div className="journal-insert__status">{tails.join(' ')}</div>}
      </aside>
    )
  }
  if (item.accent === 'receipt') {
    return (
      <aside className="journal-insert journal-insert--receipt" aria-label="小票插页" {...attributes}>
        <div className="journal-insert__art" aria-hidden="true"><i /></div>
        <div className="journal-insert__receipt-text">
          <strong>{label}</strong>
          {tails.map((tail, index) => <span key={index}>{tail}</span>)}
        </div>
      </aside>
    )
  }
  const length = Array.from(item.text).length
  return <aside className="journal-insert journal-insert--quote" data-quote-size={length <= 12 ? 'short' : length <= 24 ? 'medium' : 'long'}
    aria-label="手写摘句" {...attributes}><span>{item.text}</span></aside>
}

interface SourcesProps {
  messages: Message[]
  contact: Contact
  onOpen: (messageId: string) => void
  onClose: () => void
}
function SourcesPopover({ messages, contact, onOpen, onClose }: SourcesProps) {
  const [avatarFailed, setAvatarFailed] = useState(false)
  return (
    <div className="journal-sources" aria-label="相关聊天" role="region">
      <div className="journal-sources__head">
        <strong>相关聊天</strong>
        <span>{messages.length} 段</span>
        <button type="button" aria-label="关闭聊天列表" className="journal-sources__close" onClick={onClose}>×</button>
      </div>
      <div className="journal-sources__list">
        {messages.map((message) => {
          const name = message.senderName || (message.sender === 'self' ? '我' : contact.name)
          return (
            <button type="button" className="journal-source" key={message.id} onClick={() => onOpen(message.id)}>
              {message.sender === 'other' && contact.avatar && !avatarFailed ?
                <img className="journal-source__avatar" src={contact.avatar} alt="" onError={() => setAvatarFailed(true)} /> :
                <span className="journal-source__avatar">{name.charAt(0)}</span>
              }
              <span className="journal-source__details">
                <span className="journal-source__meta">
                  <b>{name}</b>
                  <time dateTime={message.at}>{formatSourceTime(message.at)}</time>
                </span>
                <span className="journal-source__excerpt">{message.text}</span>
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
}

interface StoryPageProps {
  page: JournalPage
  sources?: Message[]
  sourceContent?: ReactNode
  open?: boolean
  toggleSources?: () => void
  print?: boolean
  placements?: JournalDraft['placements']
  theme?: JournalTheme
  editor?: PaperEditing
}

function StoryPage({ page, sources = [], sourceContent, open, toggleSources, print, placements, editor, theme }: StoryPageProps) {
  const displayed = String(page.number).padStart(2, '0')
  const appliedTheme = page.theme ?? theme
  const headingSize = Math.min(6.85, (appliedTheme && appliedTheme.motif !== 'postal' ? 68 : 59) / Math.max(1, Array.from(page.title).length))
  return (
    <PaperCanvas label={'第 ' + displayed + ' 页 ' + page.title} variant="story" placements={placements} editor={editor} theme={appliedTheme}>{(bind) => <>
      <div className="journal-paper__airmail" aria-hidden="true" />
      <div className="journal-paper__guide" aria-hidden="true" />
      <div className="journal-paper__stamp" {...bind({ id: paperId('stamp', page.id), label: '邮戳', sectionId: page.sectionId })}
        aria-hidden={editor ? undefined : true}><span>记忆</span></div>
      <div className="journal-paper__heading">
        <h2 {...bind({ id: paperId('heading', page.id), label: '章节标题', sectionId: page.sectionId }, { fontSize: headingSize + 'cqw' })}>
          {sources.length > 0 && !print && !editor ?
            <button type="button" onClick={toggleSources} aria-expanded={open} aria-label={page.title + '，查看相关聊天'}>{page.title}</button> :
            page.title
          }
        </h2>
        <div className="journal-paper__meta">
          {sources.length > 0 && !print ? editor ?
            <span className="journal-paper__reference"><BookmarkIcon name="link" />{sources.length} 段聊天</span> :
            <button type="button" onClick={toggleSources} aria-expanded={open}>
              <BookmarkIcon name="link" /><span>{sources.length} 段聊天</span>
            </button> : <span />}
          <span>{rangeText(page.startDate, page.endDate)}</span>
        </div>
        {sourceContent}
      </div>
      <div className="journal-paper__flow" data-story-layout={page.visual?.layout} style={{
        bottom: page.closingNote ? Math.min(26, 14 + Math.max(0, Array.from(page.closingNote).length - 24) / 7) + '%' : undefined,
      }}>
        {page.visual && <figure className="journal-story-art" {...bind({
          id: chapterArtId(page.sectionId), label: '章节插画', sectionId: page.sectionId,
        })}><img src={page.visual.artwork} alt="章节插画" draggable={false} /></figure>}
        {page.items.length ? page.items.map((item) => item.kind === 'accent' ?
          <JournalAccentView key={item.id} item={item} attributes={bind({
            id: paperId('accent', page.sectionId),
            label: { ticket: '车票插页', receipt: '小票插页', quote: '手写摘句', none: '插页' }[item.accent],
            sectionId: page.sectionId, removal: 'accent',
          })} /> :
          <div className="journal-entry" key={item.id} {...bind({
            id: paperId('paragraph', page.sectionId, item.id), label: item.continued ? '续页段落' : '正文段落',
            sectionId: page.sectionId, removal: { entryId: item.entry.id },
          })}>
            <div className="journal-entry__date">
              {item.continued ? '续' : item.entry.date.replaceAll('-', '.') || '未注明'}
            </div>
            <p>{item.lines.map((line, index) => <span key={index}>{line || '\u00a0'}</span>)}</p>
          </div>
        ) : <p className="journal-paper__empty">打开编辑，写下你想留下的故事。</p>}
      </div>
      <div className={'journal-paper__bottom' + (page.number % 2 ? ' journal-paper__bottom--right' : '')}>
        {page.closingNote && <blockquote {...bind({ id: paperId('closing'), label: '结尾旁白', removal: 'closing' })}>{page.closingNote}</blockquote>}
        <span>{displayed}</span>
      </div>
    </>}</PaperCanvas>
  )
}

interface EditorProps {
  draft: JournalDraft
  onChange: (value: JournalDraft) => void
  onDesignChange: (patch: Pick<JournalDraft, 'theme' | 'artwork'>) => void
  selected: string
  setSelected: (id: string) => void
  selection: PaperObject | null
  resetSelected: () => void
  restoreDecorations: () => void
  visualBusy: boolean
  visualNotice: string
  onGenerateVisual: (section: JournalSection, direction: string) => void
}

function withoutEntry(section: JournalSection, index: number) {
  return {
    entries: section.entries.filter((_, position) => position !== index),
    accentAfter: Math.max(0, section.accentAfter - Number(index <= section.accentAfter)),
  }
}

function JournalEditor({ draft, onChange, onDesignChange, selected, setSelected, selection, resetSelected, restoreDecorations,
  visualBusy, visualNotice, onGenerateVisual }: EditorProps) {
  const section = draft.sections.find((item) => item.id === selected)
  const [visualDirection, setVisualDirection] = useState('')
  function updateSection(update: Partial<JournalSection>) {
    onChange({
      ...draft,
      sections: draft.sections.map((item) => item.id === selected ? { ...item, ...update } : item),
    })
  }
  function updateEntry(entry: JournalEntry, data: Partial<JournalEntry>) {
    if (!section) return
    updateSection({ entries: section.entries.map((item) => item.id === entry.id ? { ...item, ...data } : item) })
  }
  function createSection() {
    const id = globalThis.crypto.randomUUID()
    onChange({
      ...draft,
      sections: [...draft.sections, { id, title: '新的章节', entries: [], accent: 'none', accentText: '', accentAfter: 0 }],
    })
    setSelected(id)
  }
  return (
    <aside className="journal-editor" aria-label="回忆册编辑器">
      <div className="journal-editor__heading"><h2>编辑回忆册</h2><button type="button" onClick={createSection}>新增章节</button></div>
      <div className="journal-editor__canvas-info">
        <p>点选纸页元素后拖动，拉动右下角缩放。方向键可微调，Delete 可删除。</p>
        {selection && <div><strong>已选中 {selection.label}</strong>
          {draft.placements?.[selection.id] && <button type="button" onClick={resetSelected}>重置位置</button>}
        </div>}
        {Object.values(draft.placements ?? {}).some((placement) => placement.hidden) &&
          <button type="button" onClick={restoreDecorations}>恢复隐藏的元素</button>}
      </div>
      <JournalDesign theme={draft.theme} artwork={draft.artwork} onChange={onDesignChange} />
      <label>正在编辑<select value={selected} onChange={(event) => setSelected(event.target.value)}>
        <option value="cover">封面与结尾</option>
        {draft.sections.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
      </select></label>
      {section ? <>
        <label>章节标题<input value={section.title} maxLength={24} onChange={(event) => updateSection({ title: event.target.value })} /></label>
        <details className="journal-design">
          <summary>本章视觉工作流</summary>
          <div className="journal-design__section">
            <label>视觉方向（可留空）<input value={visualDirection} maxLength={240} disabled={visualBusy}
              onChange={event => setVisualDirection(event.target.value)} placeholder="例如：复古报刊拼贴，暖灰、钴蓝" /></label>
            <button type="button" disabled={visualBusy || !section.entries.some(entry => entry.text.trim())}
              onClick={() => onGenerateVisual(section, visualDirection)}>
              {visualBusy ? '正在生成本章视觉…' : section.visual ? '重新生成本章视觉' : '生成本章视觉'}
            </button>
            {section.visual && <>
              <label>本章插画位置<select value={section.visual.layout} disabled={visualBusy} onChange={event => {
                if (section.visual) updateSection({ visual: { ...section.visual, layout: event.target.value as typeof section.visual.layout } })
              }}>
                <option value="illustration-top">正文上方</option>
                <option value="illustration-bottom">正文下方</option>
                <option value="illustration-margin">靠右</option>
              </select></label>
              <button type="button" disabled={visualBusy} onClick={() => updateSection({ visual: undefined })}>移除本章视觉</button>
            </>}
            {visualNotice && <p role="status">{visualNotice}</p>}
            <p><a href="#settings/workflow-log" target="_blank" rel="noopener">在新标签页查看后台日志</a></p>
          </div>
        </details>
        {section.entries.map((entry, index) => (
          <fieldset key={entry.id}>
            <legend>段落 {index + 1}</legend>
            <label>日期<input type="date" value={entry.date} onChange={(event) => updateEntry(entry, { date: event.target.value })} /></label>
            <label>正文<textarea value={entry.text} rows={4} onChange={(event) => updateEntry(entry, { text: event.target.value })} /></label>
            <button type="button" className="journal-editor__subtle" onClick={() => updateSection(withoutEntry(section, index))}>移除段落</button>
          </fieldset>
        ))}
        <button type="button" onClick={() => updateSection({
          entries: [...section.entries, { id: globalThis.crypto.randomUUID(), date: '', text: '' }],
        })}>添加段落</button>
        <label>插页素材<select value={section.accent} onChange={(event) => updateSection({ accent: event.target.value as JournalAccent })}>
          {Object.entries(accentLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
        {section.accent !== 'none' && <label>插页字样<input value={section.accentText} maxLength={44} onChange={(event) => updateSection({ accentText: event.target.value })} /></label>}
        {draft.sections.length > 1 && <button type="button" className="journal-editor__subtle" onClick={() => {
          onChange({ ...draft, sections: draft.sections.filter((item) => item.id !== selected) })
          setSelected('cover')
        }}>移除章节</button>}
      </> : <>
        <label>书名<input value={draft.title} maxLength={36} onChange={(event) => onChange({ ...draft, title: event.target.value })} /></label>
        <label>章扉标题<input value={draft.coverTitle} maxLength={18} onChange={(event) => onChange({ ...draft, coverTitle: event.target.value })} /></label>
        <label>章扉说明<input value={draft.coverCaption} maxLength={28} onChange={(event) => onChange({ ...draft, coverCaption: event.target.value })} /></label>
        <label>结尾旁白<textarea value={draft.closingNote} rows={3} maxLength={100} onChange={(event) => onChange({ ...draft, closingNote: event.target.value })} /></label>
      </>}
    </aside>
  )
}

function JournalReader({ contact, messages, onOpenChat, demo = false, analysis, analysisBusy, eventId, onAnalysis }: JournalProps) {
  const storageKey = journalKey(contact.id, demo)
  const positionKey = storageKey + '.page'
  const [original] = useState(() => createJournalDraft(contact, messages, demo))
  const [saved] = useState(() => readJournalDraft(contact.id, demo))
  const [draft, setDraft] = useState(() => saved ?? original)
  const [pages, setPages] = useState(() => paginateDraft(draft, demo))
  const [index, setIndex] = useState(() => {
    if (eventId) {
      const section = draft.sections.find(item => item.eventIds?.includes(eventId))
      const page = pages.findIndex(item => item.sectionId === section?.id)
      if (page >= 0) return page + 1
    }
    return readPagePosition(positionKey)
  })
  const [sourcePage, setSourcePage] = useState<string | null>(null)
  const [notice, setNotice] = useState('')
  const [editing, setEditing] = useState(false)
  const [selection, setSelection] = useState<PaperObject | null>(null)
  const [selectedSection, setSelectedSection] = useState('cover')
  const [hasDraft, setHasDraft] = useState(() => !!saved && hasEditedContent(saved))
  const [modelReady, setModelReady] = useState<boolean | null>(null)
  const [imageReady, setImageReady] = useState<boolean | null>(null)
  const [withVisuals, setWithVisuals] = useState(false)
  const [designDirection, setDesignDirection] = useState('')
  const [generating, setGenerating] = useState(false)
  const [generationProgress, setGenerationProgress] = useState('')
  const [visualBusy, setVisualBusy] = useState(false)
  const [visualNotice, setVisualNotice] = useState('')
  const [draftRange, setDraftRange] = useState<DraftRange | null>(null)
  const [preset, setPreset] = useState<number | null>(analysis ? null : 90)
  const [generationError, setGenerationError] = useState('')
  const generationDialog = useRef<HTMLDialogElement>(null)
  const generationRequest = useRef<AbortController | null>(null)
  const visualRequest = useRef<AbortController | null>(null)
  const baseline = useRef(draft)
  const single = useSinglePage()
  const width = single ? 1 : 2
  const conversation = useMemo(() => messages.filter((message) => message.contactId === contact.id), [messages, contact.id])
  const dates = useMemo(() => conversation.reduce<DraftRange>((range, message) => {
    const day = formatDay(message.at)
    return { start: !range.start || day < range.start ? day : range.start, end: day > range.end ? day : range.end }
  }, { start: '', end: '' }), [conversation])
  const range = draftRange ?? analysis?.range ?? rangeForDays(dates, 90)
  const validRange = Boolean(range.start && range.end && range.start >= dates.start &&
    range.start <= range.end && range.end <= dates.end)
  const selectedMessages = useMemo(() => validRange ? analysisMessages(conversation, range) : [],
    [conversation, range.start, range.end, validRange])
  const reusable = reuseContactAnalysis(analysis, selectedMessages, range)
  const includedEvents = new Set(draft.sections.flatMap(section => section.eventIds ?? []))
  const reuseCount = reusable?.events.filter(event => !includedEvents.has(event.id)).length ?? 0
  const canRequestDraft = !demo && contact.kind === 'private' && conversation.length > 0

  useEffect(() => {
    if (!canRequestDraft) return
    const controller = new AbortController()
    void fetch('/api/journal', { signal: controller.signal })
      .then(async (response) => {
        const status = response.ok ? await response.json() : null
        if (!controller.signal.aborted) setModelReady(status?.configured === true)
      })
      .catch(() => { if (!controller.signal.aborted) setModelReady(false) })
    return () => controller.abort()
  }, [canRequestDraft])

  useEffect(() => {
    const controller = new AbortController()
    void fetch('/api/settings/image', { signal: controller.signal })
      .then(async response => response.ok ? response.json() : null)
      .then(result => { if (!controller.signal.aborted) setImageReady(result?.configured === true) })
      .catch(() => { if (!controller.signal.aborted) setImageReady(false) })
    return () => controller.abort()
  }, [])

  useEffect(() => () => {
    generationRequest.current?.abort()
    visualRequest.current?.abort()
  }, [])

  useEffect(() => {
    setPages(paginateDraft(draft, demo))
    let mounted = true
    void document.fonts?.ready.then(() => {
      if (mounted) setPages(paginateDraft(draft, demo))
    })
    return () => { mounted = false }
  }, [draft, demo])

  useEffect(() => {
    if (!sourcePage) return
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSourcePage(null)
    }
    window.addEventListener('keydown', closeOnEscape)
    return () => window.removeEventListener('keydown', closeOnEscape)
  }, [sourcePage])

  function selectPaperObject(object: PaperObject | null) {
    setSelection((current) => current?.id === object?.id ? current : object)
    if (object) setSelectedSection(object.sectionId ?? 'cover')
  }

  function placePaperObject(object: PaperObject, placement: PaperPlacement) {
    setDraft((current) => ({
      ...current, placements: { ...current.placements, [object.id]: placement },
    }))
  }

  function removePaperObject(object: PaperObject) {
    const removal = object.removal
    setSelection(null)
    if (!removal) {
      placePaperObject(object, { x: 0, y: 0, scale: 1, ...draft.placements?.[object.id], hidden: true })
      return
    }
    setDraft((current) => {
      const placements = { ...current.placements }
      delete placements[object.id]
      if (removal === 'closing') return { ...current, placements, closingNote: '' }
      const sections = current.sections.map((section) => {
        if (section.id !== object.sectionId) return section
        if (removal === 'accent') return { ...section, accent: 'none' as const, accentText: '' }
        const index = section.entries.findIndex((entry) => entry.id === removal.entryId)
        return index < 0 ? section : { ...section, ...withoutEntry(section, index) }
      })
      return { ...current, placements, sections }
    })
  }

  function resetSelected() {
    if (!selection) return
    const placements = { ...draft.placements }
    delete placements[selection.id]
    setDraft({ ...draft, placements })
  }

  function restoreDecorations() {
    const placements = Object.fromEntries(Object.entries(draft.placements ?? {}).map(([id, placement]) =>
      [id, placement.hidden ? { ...placement, hidden: false } : placement]))
    setDraft({ ...draft, placements })
  }

  function hasEditedContent(book: JournalDraft) {
    return book.title !== original.title || book.coverTitle !== original.coverTitle ||
      book.coverCaption !== original.coverCaption || book.closingNote !== original.closingNote ||
      JSON.stringify(book.sections) !== JSON.stringify(original.sections)
  }

  function changeDesign(patch: Pick<JournalDraft, 'theme' | 'artwork'>) {
    setDraft(current => {
      const coverArt = paperId('cover', 'art')
      const placement = current.placements?.[coverArt]
      const placements = patch.artwork && placement?.hidden
        ? { ...current.placements, [coverArt]: { ...placement, hidden: false } } : current.placements
      return { ...current, ...patch, placements }
    })
    setSelection(null)
  }

  function save() {
    if (draft.theme && !isJournalTheme(draft.theme)) {
      setNotice('请给当前版式填写模板名称。')
      return
    }
    try {
      localStorage.setItem(storageKey, JSON.stringify(draft))
      setHasDraft(hasEditedContent(draft))
      setNotice('已保存')
      setEditing(false)
      setSelection(null)
    } catch {
      setNotice('无法保存到本机，请检查浏览器存储。')
    }
  }
  function cancel() {
    visualRequest.current?.abort()
    visualRequest.current = null
    setVisualBusy(false)
    setVisualNotice('')
    setDraft(baseline.current)
    setEditing(false)
    setSelection(null)
    setNotice('')
  }
  function printJournal() {
    document.body.classList.add('printing-journey-journal')
    const cleanUp = () => document.body.classList.remove('printing-journey-journal')
    window.addEventListener('afterprint', cleanUp, { once: true })
    window.print()
  }
  function openChat(messageId: string) {
    turnPage(index)
    onOpenChat(contact.id, messageId)
  }

  function turnPage(next: number) {
    setIndex(next)
    setSourcePage(null)
    setSelection(null)
    try {
      sessionStorage.setItem(positionKey, String(next))
    } catch {
      // A browser can still navigate the book when session storage is disabled.
    }
  }

  function choosePreset(days: number) {
    setPreset(days)
    setDraftRange(rangeForDays(dates, days))
    setGenerationError('')
  }

  function changeRange(field: keyof DraftRange, value: string) {
    setPreset(null)
    setDraftRange({ ...range, [field]: value })
    setGenerationError('')
  }

  function closeGenerationDialog() {
    generationRequest.current?.abort()
    generationRequest.current = null
    setGenerating(false)
    setGenerationProgress('')
  }

  const visualStepLabels = { prompt: '生成本章提示词', image: '生成纸页参考图', layout: '重建可编辑纸页' }

  async function generateSectionVisual(section: JournalSection, direction: string) {
    if (visualRequest.current) return
    const controller = new AbortController()
    visualRequest.current = controller
    setVisualBusy(true)
    setVisualNotice('')
    const id = startWorkflow({ contactId: contact.id, bookTitle: draft.title, chapterTitle: section.title })
    const citations = new Set(section.entries.flatMap(entry => entry.sourceIds ?? (entry.sourceId ? [entry.sourceId] : [])))
    setWorkflowStep(id, 'analysis', 'done', `使用当前章节的 ${section.entries.length} 段正文与 ${citations.size} 条原话引用。`)
    try {
      const visual = await runStoryVisual(section, { id, direction, signal: controller.signal, onStep: step => setVisualNotice(visualStepLabels[step]) })
      if (controller.signal.aborted) return
      setDraft(current => {
        const id = chapterArtId(section.id)
        const previous = current.placements?.[id]
        const placements = previous?.hidden
          ? { ...current.placements, [id]: { ...previous, hidden: false } } : current.placements
        return { ...current, placements, sections: current.sections.map(item => item.id === section.id ? { ...item, visual } : item) }
      })
      setVisualNotice('本章纸页已重建，可以移动插画。点「保存」保留修改。')
    } catch (error) {
      if (!controller.signal.aborted) setVisualNotice(error instanceof Error ? error.message : '生成失败，请查看后台日志。')
    } finally {
      if (visualRequest.current === controller) {
        visualRequest.current = null
        setVisualBusy(false)
      }
    }
  }

  async function generateDraft() {
    if (!canRequestDraft || !modelReady || analysisBusy || !selectedMessages.length || generationRequest.current) return
    const controller = new AbortController()
    generationRequest.current = controller
    setGenerating(true)
    setGenerationProgress('正在整理所选日期的聊天…')
    setNotice('')
    setGenerationError('')
    const workflow = withVisuals ? startWorkflow({ contactId: contact.id, bookTitle: draft.title, range }) : null
    if (workflow) setWorkflowStep(workflow, 'analysis', 'running', `选定 ${selectedMessages.length} 条聊天。`)
    let wroteText = false
    try {
      const analyzed = reusable ?? await requestContactAnalysis(contact, selectedMessages, range, controller.signal)
      controller.signal.throwIfAborted()
      if (!reusable) onAnalysis?.(analyzed)
      const events = analyzed.events.filter(event => !includedEvents.has(event.id))
      if (!events.length) {
        throw new Error(analyzed.events.length ? '这段聊天里的事件已经写入回忆册。' : '这段聊天暂未找到足够线索，可以换一段日期再试。')
      }
      const cited = new Set(events.flatMap(event => event.sourceIds))
      const analysisSummary = `${reusable ? '复用现有分析' : '完成日期范围分析'}，提取 ${events.length} 件事、${cited.size} 条关联原话。`
      setGenerationProgress('正在把所选事件写成章节…')
      const response = await fetch('/api/journal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contact: { id: contact.id, name: contact.name },
          messages: messagePayload(selectedMessages.filter(message => cited.has(message.id))),
          events,
        }),
        signal: controller.signal,
      })
      controller.signal.throwIfAborted()
      if (response.status === 413) {
        throw new AnalysisError('这段聊天仍然太长。可以试试「最近 30 天」，或缩短开始和结束日期之间的范围。', 413)
      }
      const result = await response.json()
      controller.signal.throwIfAborted()
      if (!response.ok) throw new Error(typeof result?.error === 'string' ? result.error : '生成初稿失败，请稍后重试。')
      if (!isJournalDraft(result)) throw new Error('模型返回的书稿格式无效，请重试。')
      const firstNew = hasDraft ? draft.sections.length : 0
      let book = hasDraft ? {
        ...draft,
        closingNote: draft.closingNote || result.closingNote,
        sections: [...draft.sections, ...result.sections.map(section => ({ ...section, id: crypto.randomUUID() }))],
      } : { ...result, theme: draft.theme, artwork: draft.artwork, placements: draft.placements }
      setDraft(book)
      setHasDraft(true)
      if (!hasDraft) turnPage(0)
      else {
        const newPage = paginateDraft(book, demo).findIndex(page => page.sectionId === book.sections[draft.sections.length]?.id)
        if (newPage >= 0) turnPage(newPage + 1)
      }
      wroteText = true
      let persisted = false
      function persist() {
        try {
          localStorage.setItem(storageKey, JSON.stringify(book))
          persisted = true
        } catch {
          persisted = false
        }
      }
      persist()
      if (workflow) {
        const sections = book.sections.slice(firstNew)
        for (const [position, section] of sections.entries()) {
          controller.signal.throwIfAborted()
          const id = position === 0 ? workflow : startWorkflow({ contactId: contact.id, bookTitle: book.title, range })
          updateWorkflow(id, { bookTitle: book.title, chapterTitle: section.title })
          setWorkflowStep(id, 'analysis', 'done', `${analysisSummary} 已写成 ${sections.length} 章。`)
          try {
            const visual = await runStoryVisual(section, { id, direction: designDirection, signal: controller.signal,
              onStep: step => setGenerationProgress(`第 ${position + 1} / ${sections.length} 章 · ${visualStepLabels[step]}`) })
            book = { ...book, sections: book.sections.map(item => item.id === section.id ? { ...item, visual } : item) }
            setDraft(book)
            persist()
          } catch (error) {
            if (controller.signal.aborted) throw error
            const detail = error instanceof Error ? error.message : ''
            setNotice(`章文字已保留，视觉工作流停在「${section.title}」。${detail}`)
            generationDialog.current?.close()
            return
          }
        }
        if (firstNew === 0) turnPage(1)
      }
      setNotice(persisted ? workflow ? '已生成图文回忆册，纸页可以继续编辑。' :
        hasDraft ? '新章节已追加到回忆册。' : '初稿已生成并保存。' : '书稿已生成，浏览器未能保存。')
      generationDialog.current?.close()
    } catch (error) {
      if (workflow && !wroteText) {
        setWorkflowStep(workflow, 'analysis', controller.signal.aborted ? 'skipped' : 'failed',
          controller.signal.aborted ? '运行已取消。' : error instanceof Error ? error.message : '章节分析失败。')
        skipVisualSteps(workflow, '分析未完成。')
      }
      if (!controller.signal.aborted) {
        setGenerationError(error instanceof AnalysisError && error.status === 413
          ? '这段聊天仍然太长。可以试试「最近 30 天」，或自选更短的日期。'
          : error instanceof Error && !(error instanceof SyntaxError) && !(error instanceof TypeError)
          ? error.message : '无法读取模型响应，请稍后重试。')
      } else if (wroteText) {
        setNotice('视觉工作流已取消。已生成的章节和纸页仍在回忆册。')
      }
    } finally {
      if (generationRequest.current === controller) {
        generationRequest.current = null
        setGenerating(false)
        setGenerationProgress('')
      }
    }
  }

  const byId = new Map(messages.map((message) => [message.id, message]))
  const allPages = [null, ...pages]
  const start = Math.floor(Math.min(index, allPages.length - 1) / width) * width
  const visible = allPages.slice(start, start + width)
  const leftNumber = visible[0]?.number ?? (demo ? 8 : 1)
  const rightNumber = visible.at(-1)?.number ?? leftNumber
  const number = (value: number) => String(value).padStart(2, '0')
  const editor = editing ? { selection, select: selectPaperObject, place: placePaperObject, remove: removePaperObject } : undefined
  return (
    <section className="journey-journal" aria-label={draft.title}>
      <header className="journal-toolbar">
        <h1>{draft.title || '回忆册'}</h1>
        <div className="journal-toolbar__controls">
          {editing ? <>
            <button type="button" onClick={cancel}>取消</button>
            <button type="button" className="journal-primary" disabled={visualBusy} onClick={save}>保存</button>
          </> : <>
            <button type="button" disabled={generating} onClick={() => {
              baseline.current = draft
              setEditing(true)
              setSourcePage(null)
              setSelectedSection(visible[0]?.sectionId ?? 'cover')
              setNotice('')
            }}>
              <BookmarkIcon name="edit" />编辑
            </button>
            <button type="button" className="journal-primary" disabled={generating} onClick={printJournal}><BookmarkIcon name="upload" />导出</button>
          </>}
        </div>
      </header>
      {(notice || (canRequestDraft && !editing)) && <div className="journal-model">
        {canRequestDraft && !editing && <>
          <p>{analysisBusy ? '好友档案正在分析聊天，完成后可直接用于写回忆册。' : modelReady === null ? '正在检查文本模型。' :
            modelReady ? hasDraft ? '可以选择其他日期，为这本回忆册追加新章节。' : '先选择聊天日期，再生成回忆册初稿。' :
              <>在<a href="#settings">设置</a>中配置模型 API 后可生成初稿。当前可以编辑本地聊天摘录。</>}</p>
          <button type="button" className="button" disabled={!modelReady || generating || analysisBusy} onClick={() => {
            setGenerationError('')
            setWithVisuals(imageReady === true)
            generationDialog.current?.showModal()
          }}>
            {generating ? '正在生成…' : hasDraft ? '选择日期，新增章节' : 'AI 生成初稿'}
          </button>
        </>}
        {notice && <output role="status">{notice}{notice.includes('视觉工作流') && <> <a href="#settings/workflow-log">查看后台日志</a></>}</output>}
      </div>}
      <dialog className="panel journal-generation" ref={generationDialog}
        aria-labelledby="journal-generation-title" onClose={closeGenerationDialog}>
        <form onSubmit={(event) => { event.preventDefault(); void generateDraft() }}>
          <h2 id="journal-generation-title">选择聊天日期</h2>
          <p>生成时，仅所选日期内的聊天会发送给已配置的模型。已有分析可直接用事件和相关原话写成章节。</p>
          <div className="journal-generation__presets" role="group" aria-label="快捷日期范围">
            {generationPresets.map(({ label, days }) => <button key={days} type="button" className="button"
              aria-pressed={preset === days} disabled={generating} onClick={() => choosePreset(days)}>{label}</button>)}
          </div>
          <div className="journal-generation__dates">
            <label>开始日期<input type="date" required min={dates.start || undefined} max={dates.end || undefined}
              value={range.start} disabled={generating} onChange={(event) => changeRange('start', event.target.value)} /></label>
            <label>结束日期<input type="date" required min={dates.start || undefined} max={dates.end || undefined}
              value={range.end} disabled={generating} onChange={(event) => changeRange('end', event.target.value)} /></label>
          </div>
          <p className="journal-generation__count" aria-live="polite">{!validRange ?
            '请选择有效的日期，开始日期不能晚于结束日期。' :
            !selectedMessages.length ? '所选日期内没有聊天，请选择其他日期。' :
            `已选 ${selectedMessages.length.toLocaleString('zh-CN')} 条消息（含首尾日期）`}</p>
          <fieldset className="journal-generation__visual">
            <legend>生成方式</legend>
            <label><input type="radio" name="visual-mode" disabled={generating} checked={!withVisuals} onChange={() => setWithVisuals(false)} />仅生成文字</label>
            <label><input type="radio" name="visual-mode" disabled={generating || imageReady !== true} checked={withVisuals}
              onChange={() => setWithVisuals(true)} />生成图文版式</label>
            {imageReady !== true ? <p>在<a href="#settings">设置</a>中配置生图 API 后可生成图文版式。版式重建需要支持读图的模型。</p> :
              withVisuals && <>
                <p>每个新章节各生成一张参考图，再重建成可编辑纸页。</p>
                <label className="journal-generation__direction">视觉方向（可留空）
                  <input value={designDirection} disabled={generating} maxLength={240} onChange={event => setDesignDirection(event.target.value)}
                    placeholder="例如：手绘旅行手账，保留大幅插画和纸张质感" />
                </label>
              </>}
          </fieldset>
          {reuseCount > 0 && <p className="journal-generation__count">将复用好友档案的 {reuseCount} 件事。</p>}
          {reusable && !reuseCount && <p className="journal-generation__count">{reusable.events.length
            ? '这段日期的事件已经写入回忆册。' : '这段日期的分析暂未找到可引用的事件，可以换一段日期。'}</p>}
          {generationError && <p className="journal-generation__error" role="alert">{generationError}</p>}
          {generationProgress && <p className="journal-generation__count" role="status">{generationProgress}
            {withVisuals && <> <a href="#settings/workflow-log" target="_blank" rel="noopener">在新标签页查看后台日志</a></>}
          </p>}
          <div className="journal-generation__actions">
            <button type="button" className="button" onClick={() => generationDialog.current?.close()}>
              {generating ? '取消生成' : '取消'}
            </button>
            <button type="submit" className="button accent-button" disabled={generating || analysisBusy || !selectedMessages.length || Boolean(reusable && !reuseCount)}>
              {generating ? '正在生成…' : withVisuals ? hasDraft ? '新增图文章节' : '生成图文初稿' : hasDraft ? '新增章节' : '生成初稿'}
            </button>
          </div>
        </form>
      </dialog>
      <div className={'journal-workspace' + (editing ? ' journal-workspace--editing' : '')}>
        <div className="journal-reader">
          <div className={'journal-spread' + (single ? ' journal-spread--single' : '')}>
            {visible.map((page) => {
              if (!page) return <CoverPage key="cover" draft={draft} demo={demo} editor={editor} />
              const sources = page.sourceIds.flatMap((id) => {
                const message = byId.get(id)
                return message ? [message] : []
              })
              return <StoryPage key={page.id} page={page} sources={sources} placements={draft.placements} editor={editor} theme={draft.theme}
                open={sourcePage === page.id}
                toggleSources={() => {
                  if (sources.length === 1) { openChat(sources[0].id); return }
                  setSourcePage(sourcePage === page.id ? null : page.id)
                }}
                sourceContent={sourcePage === page.id && <SourcesPopover messages={sources} contact={contact} onOpen={openChat} onClose={() => setSourcePage(null)} />}
              />
            })}
            {!single && visible.length === 1 && <div className="journal-paper journal-paper--blank" />}
          </div>
          <nav className="journal-pagination" aria-label="回忆册翻页">
            <button type="button" disabled={!start} onClick={() => turnPage(start - width)}><span aria-hidden="true">‹</span>上一页</button>
            <span aria-live="polite">{number(leftNumber)}{rightNumber !== leftNumber && '–' + number(rightNumber)}</span>
            <button type="button" disabled={start + width >= allPages.length} onClick={() => turnPage(start + width)}>下一页<span aria-hidden="true">›</span></button>
          </nav>
        </div>
        {editing && <JournalEditor draft={draft} onChange={(next) => { setDraft(next); setSelection(null) }} onDesignChange={changeDesign}
          selected={selectedSection} setSelected={setSelectedSection} selection={selection} resetSelected={resetSelected}
          restoreDecorations={restoreDecorations} visualBusy={visualBusy} visualNotice={visualNotice} onGenerateVisual={generateSectionVisual} />}
      </div>
      {createPortal(
        <div className="journal-print-root" aria-hidden="true">
          <CoverPage draft={draft} demo={demo} />
          {pages.map((page) => <StoryPage key={page.id} page={page} placements={draft.placements} theme={draft.theme} print />)}
        </div>,
        document.body,
      )}
    </section>
  )
}

export default function Journal(props: JournalProps) {
  return <JournalReader key={journalKey(props.contact.id, props.demo)} {...props} />
}
