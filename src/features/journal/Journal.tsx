import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { formatDay } from '../../domain/archive'
import { analysisFingerprint, analysisMessages, collectedEventIds, findContactAnalysis, readGenerationPlan, type ContactAnalysis } from '../../domain/contactEvents'
import { estimateChosenStories, estimateIllustrations, estimateJournal } from '../../domain/journalEstimate'
import { formatWorkEstimate, rememberVisualEstimate } from '../../domain/workEstimate'
import { changeJournalJob, createJournalJob, confirmJournalSelection, type JournalSelection, journalJobLabel, journalJobPending, listJournalJobs,
  readJournalJob, readJournalJobOptions, saveJournalJobOptions, submitJournalMessages,
  type JournalJob, type JournalJobOptions } from '../../domain/journalJobs'
import { changeStoryVisualJob, createStoryVisualJob, isVisualJobActive, listStoryVisualJobs,
  visualJobStateLabel, visualStepLabels, visualQueueSummary, type StoryVisualJob } from '../../domain/storyVisualJobs'
import type { Contact, Message } from '../../domain/types'
import { isJournalTheme, type JournalTheme } from '../../domain/journalTheme'
import { setWorkflowStep, startWorkflow, updateWorkflow } from '../../domain/workflowLog'
import {
  chapterArtId, createJournalDraft, isJournalDraft, journalKey, readJournalDraft,
  type JournalAccent, type JournalDraft, type JournalEntry, type JournalSection, type PaperNote, type PaperPlacement,
} from './draft'
import { PAPER_METRICS, paginateDraft, paperUnit, type JournalPage } from './layout'
import { useArtBounds } from './artBounds'
import { SceneCrop } from './SceneCrop'
import { pendingJacket, readBookmark, saveBookmark, type ShelfBook } from '../library/books'
import { Flourish, FooterSprig, JournalDate, PaperStamp } from './Stationery'
import { exportJournalPage, type JournalImageRatio } from './shareImage'
import { noteObject, PaperCanvas, paperId, type PaperEditing, type PaperObject } from './PaperCanvas'
import type { NoteTarget } from './PaperNotes'
import JournalDesign, { prepareImage } from './JournalDesign'
import { runStoryVisual, skipVisualSteps } from './storyVisualWorkflow'
import { readStoryVisuals, releaseRemovedArt, storeChangedArt, withoutStoredArtwork } from './storyVisualStorage'
import { pendingIllustrations, resolveVisualJobs, useLiveArt, withArrivedArt } from './visualSync'
import { applyArtwork, assetKey, getIllustration, hydrateArt, illustrations, pageTarget, type ArtTarget } from './pageArt'
import PageArtDialog from './PageArtDialog'
import './journal.css'
import StoryReview, { clearChoices } from './StoryReview'

interface JournalProps {
  onBackground: () => void
  portraitDemo: boolean
  contact: Contact
  shelfBook?: ShelfBook
  characterContext: string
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
function carryStoredVisuals(book: JournalDraft, current: JournalDraft): JournalDraft {
  return hydrateArt(book,Object.fromEntries(illustrations(current).flatMap(a=>a.visual?[[assetKey(a),a.visual]]:[])))
}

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
  const titleSize = Math.min(16, 82 / Array.from(title).length)
  return (
    <PaperCanvas label="回忆册章扉" variant="cover" coverNotes={draft.coverNotes} placements={draft.placements} editor={editor} theme={draft.theme} paperStock={draft.paperStock}>{(bind) => <>
      <div className="journal-stationery" aria-hidden="true"/>
      <div className="journal-cover__brand">wejourney</div>
      {demo ? (
        <div className="journal-cover__stamp" {...bind({ id: paperId('cover', 'stamp'), label: '章扉邮戳' })} aria-hidden={editor ? undefined : true}>
          <div className="journal-cover__stamp-art" />
          <div className="journal-cover__postmark"><span>青岛</span><i /><i /><i /></div>
        </div>
      ) : <PaperStamp motif={draft.theme?.motif} variant={0}/>}
      <h2 className="journal-cover__title" {...bind({ id: paperId('cover', 'title'), label: '章扉标题' }, { fontSize: titleSize + 'cqw' })}>{title}</h2>
      <figure className="journal-cover__postcard" {...bind({ id: paperId('cover', 'art'), label: draft.artwork ? '章扉插画' : demo ? '章扉明信片' : '章扉信封' })}>
        {draft.artwork ? <img className="journal-cover__generated-art" src={draft.artwork} alt="生成的章扉插画" draggable={false} /> : draft.jacket ?
          <div className="journal-cover__jacket" data-jacket={draft.jacket} role="img" aria-label="书架封面插画" /> : demo ?
          <div className="journal-cover__art" role="img" aria-label="丝网印刷风格的青岛海岸明信片" /> :
          <div className="journal-cover__envelope" aria-hidden="true"><div className="journal-cover__monogram">♡</div></div>
        }
        {draft.coverCaption && <figcaption style={{ fontSize: Math.min(3.25, 74 / Array.from(draft.coverCaption).length) + 'cqw' }}>{draft.coverCaption}</figcaption>}
      </figure>
      <div className="journal-paper__bottom"><span>{demo ? '08' : '01'}</span></div>
    </>}</PaperCanvas>
  )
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
  sourceLookup?: ReadonlyMap<string, Message>
  sourcePage?: string | null
  onSources?: (partId: string, sources: Message[]) => void
  onOpenChat?: (messageId: string) => void
  onCloseSources?: () => void
  contact?: Contact
  print?: boolean
  placements?: JournalDraft['placements']
  theme?: JournalTheme
  editor?: PaperEditing
}

const frameStyle = (box: { x: number; y: number; width: number; height: number }): CSSProperties => ({
  left: paperUnit(box.x), top: paperUnit(box.y), width: paperUnit(box.width), height: paperUnit(box.height),
})

function StoryPage({ page, sourceLookup, sourcePage, onSources, onOpenChat, onCloseSources, contact, print, placements, editor, theme }: StoryPageProps) {
  const displayed = String(page.number).padStart(2, '0')
  const spare = PAPER_METRICS.bodyHeight - page.used
  const gaps = Math.max(1, page.sections.length - 1)
  const extraGap = page.sections.length > 1 ? Math.min(34, Math.max(0, spare * .65 / gaps)) : 0
  const inset = Math.min(78, Math.max(0, spare - extraGap * gaps) * .32)
  const paperStyle = {
    '--journal-bodyFontSize': paperUnit(page.fontSize),
    top: paperUnit(40 + inset), gap: paperUnit(page.sectionGap + extraGap),
  } as CSSProperties
  return (
    <PaperCanvas label={'第 ' + displayed + ' 页 ' + page.title} variant="story" content={page} placements={placements} editor={editor}
      theme={theme} paperStock={page.paperStock} folio={page.number}>{(bind) => <>
      <div className="journal-stationery" aria-hidden="true"><i /></div>
      <div className="journal-entries" style={paperStyle}>
        {page.sections.map((part, sectionIndex) => {
          const sources = part.sourceIds.flatMap(id => {
            const message = sourceLookup?.get(id)
            return message ? [message] : []
          })
          const open = sourcePage === part.id
          const canOpen = sources.length > 0 && !print && !editor
          const { title, art, visual } = part
          const crop = art?.bounds.crop
          return <section key={part.id} className="journal-entries__story" style={{ height: paperUnit(part.height) }} data-section-id={part.sectionId}>
            <header className="journal-entries__header" style={{ height: paperUnit(part.header) }}>
              {!sectionIndex && <PaperStamp motif={theme?.motif} variant={page.number} />}
              <div className="journal-entries__meta">
                <JournalDate first={part.startDate} last={part.endDate}/>
                {canOpen && <button type="button" aria-expanded={open} onClick={() => onSources?.(part.id, sources)}>
                  <BookmarkIcon name="link" />{sources.length} 段聊天
                </button>}
              </div>
              <h2 {...bind({ id: paperId('heading', part.id), label: '章节标题', sectionId: part.sectionId }, { fontSize: paperUnit(part.headingSize) })}>
                {canOpen ? <button type="button" onClick={() => onSources?.(part.id, sources)} aria-expanded={open}
                  aria-label={title + '，查看相关聊天'}><span>{title}</span></button> : <span>{title}</span>}
              </h2>
              {open && canOpen && contact && onOpenChat && onCloseSources && <SourcesPopover messages={sources} contact={contact}
                onOpen={onOpenChat} onClose={onCloseSources} />}
            </header>
            <div className="journal-entries__flow">
              {art && visual && crop && <figure className="journal-entries__art"
                data-object-placement={art.layout} data-art-kind={art.bounds.cutout ? 'sticker' : 'photo'} {...bind({
                  id: chapterArtId(part.artId??part.sectionId), label: '章节插画', sectionId: part.sectionId,
                }, frameStyle(art))}>
                <div className="journal-photo">
                  <div className="journal-photo__crop">
                    <img src={visual.artwork} alt="章节插画" draggable={false} style={{
                      width: 100 / crop.width + '%', height: 100 / crop.height + '%',
                      left: -100 * crop.x / crop.width + '%', top: -100 * crop.y / crop.height + '%',
                    }} />
                  </div>
                  <i aria-hidden="true"/>
                </div>
              </figure>}
              {part.items.length ? part.items.map(item => item.kind === 'accent' ?
                <aside className="journal-entries__accent" data-accent={item.accent} key={item.id} {...bind({
                  id: paperId('accent', part.sectionId),
                  label: { ticket: '车票插页', receipt: '小票插页', quote: '手写摘句', none: '插页' }[item.accent],
                  sectionId: part.sectionId, removal: 'accent',
                }, frameStyle(item.box))}><span>{item.accent === 'quote' ? '「' + item.text + '」' : item.text.replaceAll('｜', ' · ')}</span></aside> :
                <div className="journal-entries__entry" key={item.id} data-entry-fragment={item.id} {...bind({
                  id: paperId('paragraph', part.sectionId, item.id), label: item.continued ? '续页段落' : '正文段落',
                  sectionId: part.sectionId, removal: { entryId: item.entry.id },
                }, { top: paperUnit(item.top), height: paperUnit(item.rows.at(-1)!.y + item.rows.at(-1)!.height - item.top) })}>
                  {item.date && <span className="journal-entries__date" style={{
                    left: paperUnit(item.rows[0].x - 73), lineHeight: paperUnit(item.rows[0].height),
                  }}>{item.date}</span>}
                  <p>{item.rows.map((row, index) => <span key={index} style={{
                    ...frameStyle({ ...row, y: row.y - item.top }), lineHeight: paperUnit(row.height),
                  }}><i>{row.text || '\u00a0'}</i></span>)}</p>
                </div>
              ) : !print && !art && <p className="journal-entries__empty" style={{ top: paperUnit(part.header) }}>在编辑中写下这个故事。</p>}
              {part.note && part.noteBox && <blockquote className="journal-entries__note" {...bind({
                id: paperId('story-note', part.sectionId), label: '故事短评', sectionId: part.sectionId, removal: 'story-note',
              }, frameStyle(part.noteBox))}><Flourish /><span>{part.note}</span></blockquote>}
            </div>
          </section>
        })}
        {page.closingNote && <blockquote className="journal-entries__closing" {...bind({
          id: paperId('closing'), label: '结尾旁白', removal: 'closing',
        }, { height: paperUnit(page.closingHeight) })}>{page.closingNote}</blockquote>}
      </div>
      <div className="journal-entries__page-number"><FooterSprig/><i/><span>{displayed}</span></div>
    </>}</PaperCanvas>
  )
}

function JournalExport({ pages, initial, draft, demo, onClose, onPrint }: {
  pages: (JournalPage | null)[]; initial: number; draft: JournalDraft; demo: boolean; onClose: () => void; onPrint: () => void
}) {
  const [selected, setSelected] = useState(initial)
  const [ratio, setRatio] = useState<JournalImageRatio>('3:4')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const preview = useRef<HTMLDivElement>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const index = Math.min(selected, pages.length - 1)
  const page = pages[index]
  useEffect(() => { dialog.current?.showModal() }, [])
  async function download() {
    const paper = preview.current?.querySelector<HTMLElement>('.journal-paper')
    if (!paper) return
    setBusy(true)
    setError('')
    try {
      await exportJournalPage(paper, 'wejourney-' + String(page?.number ?? (demo ? 8 : 1)).padStart(2, '0') + '-' + ratio.replace(':', 'x'), ratio)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '导出失败，请重试。')
    } finally { setBusy(false) }
  }
  return <dialog className="panel journal-export" ref={dialog} onClose={onClose}>
    <div className="journal-export__head"><h2>导出回忆册</h2>
      <button className="icon-button" type="button" aria-label="关闭导出" onClick={onClose}>×</button>
    </div>
    <div className="journal-export__content">
      <div ref={preview} className="journal-export__preview" data-ratio={ratio} aria-hidden="true">
        {page ? <StoryPage page={page} placements={draft.placements} theme={draft.theme} print /> : <CoverPage draft={draft} demo={demo} />}
      </div>
      <div className="journal-export__options">
        <label>选择单页<select value={index} disabled={busy} onChange={event => setSelected(Number(event.target.value))}>
          {pages.map((item, i) => <option key={item?.id ?? 'cover'} value={i}>
            {String(item?.number ?? (demo ? 8 : 1)).padStart(2, '0')}　{item?.title ?? '封面'}
          </option>)}
        </select></label>
        <div className="journal-export__ratios">
          {(['3:4', '9:16'] as const).map(option => <button type="button" key={option} className="button"
            disabled={busy} onClick={() => setRatio(option)} aria-pressed={option === ratio}>
            <b>{option}</b><span>{option === '3:4' ? '小红书图文' : '抖音竖图'}<small>{option === '3:4' ? '1080 × 1440' : '1080 × 1920'}</small></span>
          </button>)}
        </div>
        {error && <p role="alert">{error}</p>}
        <button className="button accent-button" type="button" onClick={() => void download()} disabled={busy}>
          {busy ? '正在生成图片…' : '保存单页 PNG'}</button>
        <button className="button" type="button" onClick={() => { dialog.current?.close(); onPrint() }} disabled={busy}>打印整本 / 存为 PDF</button>
      </div>
    </div>
  </dialog>
}

interface EditorProps {
  draft: JournalDraft
  characterContext: string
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
  onChooseVisual: (section: JournalSection, file: File) => void
  onEditArt?:()=>void
}

function withoutEntry(section: JournalSection, index: number) {
  return {
    entries: section.entries.filter((_, position) => position !== index),
    pageArt: section.pageArt?.filter(a=>a.entryId!==section.entries[index]?.id),
    accentAfter: Math.max(0, section.accentAfter - Number(index <= section.accentAfter)),
  }
}

function JournalEditor({ draft, characterContext, onChange, onDesignChange, selected, setSelected, selection, resetSelected, restoreDecorations,
  visualBusy, visualNotice, onGenerateVisual, onChooseVisual,onEditArt }: EditorProps) {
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
        <p><strong>点纸页空白处写手记</strong>，点已有手记可修改。拖动调整位置，拉右下角缩放。方向键微调，Delete 删除。</p>
        {selection && <div><strong>已选中 {selection.label}</strong>
          {onEditArt&&<button type="button" disabled={visualBusy} onClick={onEditArt}>AI 修改插画</button>}
          {draft.placements?.[selection.id] && <button type="button" onClick={resetSelected}>重置位置</button>}
        </div>}
        {Object.values(draft.placements ?? {}).some((placement) => placement.hidden) &&
          <button type="button" onClick={restoreDecorations}>恢复隐藏的元素</button>}
      </div>
      <div className="journal-stock" role="group" aria-label="内页纸张">
        {([['grid', '奶油方格'], ['dots', '蔷薇点阵'], ['lined', '薄荷横线']] as const).map(([stock, label]) =>
          <button key={stock} type="button" data-stock={stock} aria-pressed={(draft.paperStock ?? 'grid') === stock}
            onClick={() => onChange({ ...draft, paperStock: stock })}><i aria-hidden="true"/>{label}</button>)}
      </div>
      <JournalDesign theme={draft.theme} artwork={draft.artwork} onChange={onDesignChange} />
      <label>正在编辑<select value={selected} onChange={(event) => setSelected(event.target.value)}>
        <option value="cover">封面与结尾</option>
        {draft.sections.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
      </select></label>
      {section ? <>
        <label>章节标题<input value={section.title} maxLength={24} onChange={(event) => updateSection({ title: event.target.value })} /></label>
        <label>故事短评<textarea value={section.note ?? ''} maxLength={38} rows={2}
          onChange={event => updateSection({ note: event.target.value })} /></label>
        <details className="journal-design">
          <summary>本章插画</summary>
          <div className="journal-design__section">
            <label>本地照片或贴纸<input type="file" accept="image/png,image/jpeg,image/webp" disabled={visualBusy}
              onChange={event => {
                const file = event.target.files?.[0]
                if (file) onChooseVisual(section, file)
                event.target.value = ''
              }} /></label>
            <p>历史人物线索 · {characterContext}</p>
            <p className="wj-estimate">{formatWorkEstimate(estimateIllustrations(1,1,[section]))}</p>
            <label>画面补充（可留空）<input value={visualDirection} maxLength={240} disabled={visualBusy}
              onChange={event => setVisualDirection(event.target.value)} placeholder="例如：想象中下班后的炒饭摊，暖色灯光" /></label>
            <button type="button" disabled={visualBusy || !section.entries.some(entry => entry.text.trim())}
              onClick={() => onGenerateVisual(section, visualDirection)}>
              {visualBusy ? '正在生成本章视觉…' : section.visual ? '重新生成本章视觉' : '生成本章视觉'}
            </button>
            {section.visual && <>
              <SceneCrop section={section} onChange={artCrop => {
                const placements = { ...draft.placements }
                delete placements[chapterArtId(section.id)]
                onChange({ ...draft, placements, sections: draft.sections.map(item => item.id === selected ? { ...item, artCrop } : item) })
              }}/>
              <label>图文排版<select value={section.artLayout ?? 'auto'} disabled={visualBusy}
                onChange={event => {
                  const placements = { ...draft.placements }
                  delete placements[chapterArtId(section.id)]
                  const artLayout = event.target.value as JournalSection['artLayout']
                  onChange({ ...draft, placements, sections: draft.sections.map(item => item.id === selected ? { ...item, artLayout } : item) })
                }}>
                <option value="auto">自动 · 按图片比例排版</option>
                <option value="wide">大图穿插</option>
                <option value="left">插画靠左 · 文字环绕</option>
                <option value="right">插画靠右 · 文字环绕</option>
              </select></label>
              <button type="button" disabled={visualBusy} onClick={() => onChange(applyArtwork(draft,{sectionId:section.id,layerId:section.id,page:0,scene:section},{remove:true}))}>移除本章视觉</button>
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

function JournalReader({ contact, characterContext, onBackground, shelfBook, messages, onOpenChat, demo = false, portraitDemo, analysis, analysisBusy, eventId, onAnalysis }: JournalProps) {
  const storageKey = journalKey(contact.id, demo)
  async function getBackground() {
    const [{ loadPortrait }, recall, art] = await Promise.all([import('../../domain/portraits'), import('../../domain/portrait/recall'), import('../../domain/portrait/characterArt')])
    const [memories,reference] = await Promise.all([loadPortrait(contact.id, portraitDemo, messages),art.loadCharacterArt(contact.id,portraitDemo).catch(()=>undefined)])
    return {
      visual: (section: JournalSection) => recall.sceneContext(characterContext, memories, section),
      reference: (section: JournalSection) => art.characterReference(reference,memories,characterContext,section),
      writing: () => recall.writingHints(memories, selectedMessages, range.end, characterContext),
    }
  }
  const positionKey = storageKey + '.page'
  const [original] = useState(() => ({ ...createJournalDraft(contact, messages, demo), ...pendingJacket(storageKey) }))
  const [saved] = useState(() => readJournalDraft(contact.id, demo))
  const [draft, setDraft] = useState<JournalDraft>(() => {
    const book = saved ?? original
    const coverTitle = shelfBook && (!book.coverTitle.trim() || book.coverTitle === '从聊天写起')
      ? shelfBook.title : book.coverTitle
    return { ...book, coverTitle, jacket: book.jacket ?? shelfBook?.style }
  })
  const layers=useMemo(()=>illustrations(draft),[draft.sections])
  const bounds = useArtBounds(layers)
  const [exportPage, setExportPage] = useState<number | null>(null)
  const [printing,setPrinting]=useState(false)
  const [fontRevision, setFontRevision] = useState(0)
  const pages = useMemo(() => paginateDraft(draft, demo, bounds), [draft, demo, bounds, fontRevision])
  const [index, setIndex] = useState(() => {
    if (eventId) {
      // Deep links from the galaxy carry a real journal section id. Older links
      // still carry an event id, so keep that lookup as a fallback.
      const section = draft.sections.find(item => item.id === eventId || item.eventIds?.includes(eventId))
      const page = pages.findIndex(item => item.sections.some(part => part.sectionId === section?.id))
      if (page >= 0) return page + 1
    }
    return readBookmark(storageKey)?.page ?? readPagePosition(positionKey)
  })
  const [sourcePage, setSourcePage] = useState<string | null>(null)
  const [notice, setNotice] = useState('')
  const [editing, setEditing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [selection, setSelection] = useState<PaperObject | null>(null)
  const [artTarget,setArtTarget]=useState<ArtTarget>()
  const [selectedSection, setSelectedSection] = useState('cover')
  const [hasDraft, setHasDraft] = useState(() => !!saved && hasEditedContent(saved))
  const [modelReady, setModelReady] = useState<boolean | null>(null)
  const [imageReady, setImageReady] = useState<boolean | null>(null)
  const [withVisuals, setWithVisuals] = useState(false)
  const [reviewFirst,setReviewFirst]=useState(true)
  const [reuse,setReuse]=useState(true)
  const [eventLimit,setEventLimit]=useState<number>()
  const [imageParallel,setImageParallel]=useState(3)
  const [planning,setPlanning]=useState(false)
  const [checkingReuse,setCheckingReuse]=useState(false)
  const reuseCheck=useRef<AbortController|null>(null)
  const [showReview,setShowReview]=useState(false)
  const [designDirection, setDesignDirection] = useState('')
  const [generating, setGenerating] = useState(false)
  const [generationProgress, setGenerationProgress] = useState('')
  const [visualBusy, setVisualBusy] = useState(false)
  const [visualNotice, setVisualNotice] = useState('')
  const [visualQueueBusy, setVisualQueueBusy] = useState(false)
  const [visualError, setVisualError] = useState('')
  const [visualRetry, setVisualRetry] = useState(0)
  const [artworkReady, setArtworkReady] = useState(() => !saved||!illustrations(saved).some(a => a.visualStored))
  const [draftRange, setDraftRange] = useState<DraftRange | null>(null)
  const [preset, setPreset] = useState<number | null>(analysis ? null : 90)
  const [generationError, setGenerationError] = useState('')
  const [job, setJob] = useState<JournalJob | null>(null)
  const [pollAgain, setPollAgain] = useState(0)
  const generationDialog = useRef<HTMLDialogElement>(null)
  const generationRequest = useRef<AbortController | null>(null)
  const visualRequest = useRef<AbortController | null>(null)
  const presentJob = useRef<JournalJob | null>(null)
  const autoApplyJob = useRef<string | null>(null)
  const jobOptions = useRef(new Map<string, JournalJobOptions>())
  const baseline = useRef(draft)
  const storageRevision = useRef(saved?.updatedAt)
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
  const priorAnalysis=useMemo(()=>{
    if(!reviewFirst||!selectedMessages.length||!eventLimit)return
    const previous=findContactAnalysis(contact.id,range,selectedMessages)
    if(previous?.events.length&&previous.events.length<=Math.max(12,eventLimit*2))return previous
  },[contact.id,range.start,range.end,selectedMessages,reviewFirst,eventLimit,analysis])
  const canRequestDraft = !demo && contact.kind === 'private' && conversation.length > 0
  useEffect(()=>{
    if(!canRequestDraft)return
    const controller=new AbortController()
    void readGenerationPlan(AbortSignal.any([controller.signal,AbortSignal.timeout(6000)]))
      .then(plan=>{if(!controller.signal.aborted)setImageParallel(plan.imageConcurrency)})
      .catch(()=>{})
    return ()=>controller.abort()
  },[canRequestDraft,showReview])
  const initialEstimate=useMemo(()=>planning && !checkingReuse && selectedMessages.length
    ? estimateJournal(selectedMessages,reviewFirst,!!priorAnalysis&&reuse,eventLimit??24,withVisuals,imageParallel)
    : undefined,[planning,checkingReuse,selectedMessages,reviewFirst,priorAnalysis,reuse,eventLimit,withVisuals,imageParallel])
  const liveArt = useLiveArt(contact.id, canRequestDraft, {
    draft, paused: !artworkReady || saving || !!artTarget || visualBusy || generating || exportPage!==null || printing,
    receive: receipt => {
      if(receipt.warning)setNotice(receipt.warning)
      if (storageRevision.current === receipt.before) storageRevision.current = receipt.updatedAt
      // An edit session can accept a finished drawing without touching unsaved text or notes.
      // Cancel must keep the new drawing, too.
      baseline.current = withArrivedArt(baseline.current, receipt)
      setDraft(current => withArrivedArt(current, receipt))
    },
  })
  const {jobs:visualJobs,loaded:visualJobsLoaded}=liveArt
  const pendingArt = artworkReady ? pendingIllustrations(visualJobs, draft) : []
  const needed = new Set(draft.sections.filter(s=>!s.textOnly && !s.visual && !s.visualStored).map(s=>s.id))
  const bySection=new Map(draft.sections.map(s=>[s.id,s]))
  const handledSections = new Set(visualJobs.flatMap(task => task.sections
    .filter(s => s.status==='completed'||s.status==='queued'||s.status==='running').map(s=>s.id)))
  const activeVisualJob = visualJobs.find(task => task.status === 'running') ?? visualJobs.find(isVisualJobActive)
  // The server retries all failed/cancelled chapters together. If even one
  // already has a drawing, offer a new batch containing only the missing ones.
  const retryJob = visualJobs.find(task => {
    if(task.recoveredFrom||!['partial','failed','cancelled'].includes(task.status))return false
    const retryable=task.sections.filter(s=>s.status==='failed'||s.status==='cancelled')
    return retryable.length>0&&retryable.every(s=>needed.has(s.id)&&!handledSections.has(s.id))
  })
  for(const s of retryJob?.sections??[])if(s.status==='failed'||s.status==='cancelled')handledSections.add(s.id)
  const shownVisualJob = activeVisualJob ?? retryJob ??
    visualJobs.find(task=>task.completed>0 && task.sections.some(s=>s.status==='completed'&&bySection.has(s.id))) ??
    visualJobs.find(task=>!task.recoveredFrom)
  const inBook=new Set(shownVisualJob?.sections.filter(s=>s.status==='completed' && bySection.get(s.id)?.visual &&
    bySection.get(s.id)?.visualJobId===shownVisualJob.id).map(s=>s.id))
  const awaitingBatch=pendingArt.filter(item=>item.jobId===shownVisualJob?.id).length
  const loadingBatch=!!shownVisualJob && !isVisualJobActive(shownVisualJob) && awaitingBatch>0
  const firstIllustration=pages.findIndex(page=>page.sections.some(s=>s.art&&inBook.has(s.sectionId)))
  const availableDraft=job?.status==='completed'&&isJournalDraft(job.result?.draft)?job.result.draft:undefined
  const canRestoreBatch=!!availableDraft&&!!shownVisualJob&&shownVisualJob.status==='completed'&&
    shownVisualJob.total>=3&&shownVisualJob.total===availableDraft.sections.length&&
    new Set(shownVisualJob.sections.map(s=>s.title)).size===shownVisualJob.total&&
    (shownVisualJob.bookTitle===availableDraft.title.trim().slice(0,150)||shownVisualJob.sections.every(s=>s.aliases?.length))&&
    shownVisualJob.sections.every((s,i)=>s.title===availableDraft.sections[i].title.trim().slice(0,160))
  const unillustrated = draft.sections.filter(section =>
    !section.textOnly && !section.visual && !section.visualStored && !section.visualJobId && !handledSections.has(section.id) &&
    section.entries.some(entry => entry.text.trim()))

  useEffect(() => {
    const latest=readJournalDraft(contact.id,demo)??saved
    if (!latest||!illustrations(latest).some(a=>a.visualStored)) {
      setArtworkReady(true)
      return
    }
    let mounted = true
    void readStoryVisuals(storageKey,latest).then(assets => {
      if (!mounted) return
      setDraft(current => hydrateArt(current,assets))
    }).catch(() => {
      if (mounted) setVisualError('暂时无法从浏览器读取已保存的配图。')
    }).finally(() => { if (mounted) setArtworkReady(true) })
    return () => { mounted = false }
  }, [saved, storageKey, contact.id, demo, visualRetry])

  // Another open tab can finish writing a queued image first. Refresh the
  // metadata and its IndexedDB blobs together, without replacing a live edit.
  useEffect(() => {
    if (!canRequestDraft || editing || saving || generating || artTarget) return
    let disposed = false
    async function refreshBook() {
      const latest = readJournalDraft(contact.id, demo)
      if (!latest || latest.updatedAt === storageRevision.current) return
      const assets = await readStoryVisuals(storageKey, latest)
      if (disposed || readJournalDraft(contact.id,demo)?.updatedAt !== latest.updatedAt) return
      storageRevision.current = latest.updatedAt
      setDraft(hydrateArt(latest, assets))
      setHasDraft(hasEditedContent(latest))
    }
    const refresh = () => { void refreshBook().catch(() => { if(!disposed)setVisualError('暂时无法载入其他窗口保存的插画。') }) }
    const changed = (event:StorageEvent) => { if(event.key===storageKey)refresh() }
    window.addEventListener('storage',changed)
    window.addEventListener('focus',refresh)
    refresh()
    return () => {
      disposed=true
      window.removeEventListener('storage',changed)
      window.removeEventListener('focus',refresh)
    }
  },[canRequestDraft, contact.id, demo, storageKey, editing, saving, generating, artTarget, visualRetry])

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
    if (!canRequestDraft) return
    const controller = new AbortController()
    void listJournalJobs(contact.id, controller.signal).then(async ({ jobs }) => {
      if (presentJob.current || generationRequest.current) return
      const next = jobs.find(item => item.status !== 'cancelled' && !saved?.appliedJobIds?.includes(item.id))
      if (!next) return
      const latest = await readJournalJob(next.id, controller.signal)
      if (!controller.signal.aborted && !presentJob.current && !generationRequest.current) updateJob(latest)
    }).catch(() => {})
    return () => controller.abort()
  }, [canRequestDraft, contact.id, saved])

  const pendingJob = job && journalJobPending(job) ? job.id : null
  useEffect(() => {
    if (!pendingJob) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    async function poll(id: string) {
      try {
        const latest = await readJournalJob(id, controller.signal)
        if (presentJob.current?.id !== id || !journalJobPending(presentJob.current)) return
        updateJob(latest)
        setGenerationError('')
        if (latest.status === 'failed' || latest.status === 'partial') {
          const workflow = optionsFor(id)?.workflow
          if (workflow) setWorkflowStep(workflow, 'analysis', 'failed', latest.error ?? '文字生成中断。')
        }
        if (!journalJobPending(latest)) return
      } catch (error) {
        if (controller.signal.aborted) return
        setGenerationError(error instanceof Error ? error.message : '等待本地服务恢复连接。')
      }
      if (!controller.signal.aborted) timer = setTimeout(() => void poll(id), 1700)
    }
    void poll(pendingJob)
    return () => { controller.abort(); clearTimeout(timer) }
  }, [pendingJob, pollAgain])

  useEffect(() => {
    if (job?.status === 'completed' && autoApplyJob.current === job.id && !editing && !generating&&!artTarget) {
      autoApplyJob.current = null
      void applyJob(job)
    }
  })

  useEffect(() => {
    const controller = new AbortController()
    void fetch('/api/settings/image', { signal: controller.signal })
      .then(async response => response.ok ? response.json() : null)
      .then(result => { if (!controller.signal.aborted) setImageReady(result?.configured === true) })
      .catch(() => { if (!controller.signal.aborted) setImageReady(false) })
    return () => controller.abort()
  }, [])

  useEffect(() => {
    function stopPageRequests() {
      reuseCheck.current?.abort()
      generationRequest.current?.abort()
      visualRequest.current?.abort()
    }
    window.addEventListener('pagehide', stopPageRequests)
    return () => {
      window.removeEventListener('pagehide', stopPageRequests)
      stopPageRequests()
    }
  }, [])

  useEffect(() => {
    let mounted = true
    void document.fonts?.load('500 24px "Journal WenKai"').then(() => {
      if (mounted) setFontRevision(value => value + 1)
    }).catch(() => { /* Keep the fallback font shared with the measuring canvas. */ })
    return () => { mounted = false }
  }, [])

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
    if (object.sectionId && !placement.frame && !placement.hidden) {
      const art = pages.flatMap(page => page.sections).find(part => part.artId&&chapterArtId(part.artId)===object.id&&part.art)?.art
      if (art) placement = { ...placement, frame: { x: art.x, y: art.y, width: art.width } }
    }
    setDraft((current) => ({
      ...current, placements: { ...current.placements, [object.id]: placement },
    }))
  }

  function changeNote(object: PaperObject, value?: PaperNote) {
    setDraft(current => {
      const placements = { ...current.placements }
      const scale = placements[object.id]?.scale ?? 1
      // The composer uses the visible position, including any previous drag.
      if (value && scale !== 1) placements[object.id] = { x: 0, y: 0, scale }
      else delete placements[object.id]
      const change = (notes: PaperNote[] = []) => {
        if (!value) return notes.filter(note => note.id !== object.noteId)
        return notes.some(note => note.id === value.id)
          ? notes.map(note => note.id === value.id ? value : note) : [...notes, value]
      }
      if (!object.sectionId) return { ...current, placements, coverNotes: change(current.coverNotes) }
      return { ...current, placements, sections: current.sections.map(section => section.id === object.sectionId
        ? { ...section, notes: change(section.notes) } : section) }
    })
  }

  function writeNote(target: NoteTarget) {
    const object = noteObject(target)
    changeNote(object, target.note)
    selectPaperObject(object)
  }

  function removePaperObject(object: PaperObject) {
    const removal = object.removal
    setSelection(null)
    if (object.noteId) { changeNote(object); return }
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
        if (removal === 'story-note') return { ...section, note: '' }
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
    return book.title !== original.title || book.coverCaption !== original.coverCaption || book.closingNote !== original.closingNote ||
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

  function persistBook(book: JournalDraft) {
    const durable = new Set(illustrations(book).filter(a=>a.visualStored).map(a=>a.id))
    const updatedAt = Math.max(Date.now(), (storageRevision.current ?? 0) + 1, (book.updatedAt ?? 0) + 1)
    localStorage.setItem(storageKey, JSON.stringify({ ...withoutStoredArtwork(book, durable), updatedAt }))
    storageRevision.current = updatedAt
    localStorage.removeItem(storageKey + '.jacket')
  }

  function checkBookRevision() {
    if (readJournalDraft(contact.id, demo)?.updatedAt !== storageRevision.current) {
      throw new Error('这本回忆册已在其他窗口更新。请刷新后重新编辑，以免覆盖新内容。')
    }
  }

  async function save() {
    if (saving) return
    if (draft.theme && !isJournalTheme(draft.theme)) {
      setNotice('请给当前版式填写模板名称。')
      return
    }
    setSaving(true)
    try {
      checkBookRevision()
      await storeChangedArt(storageKey,baseline.current,draft)
      checkBookRevision()
      persistBook(draft)
      releaseRemovedArt(storageKey,baseline.current,draft)
      setHasDraft(hasEditedContent(draft))
      setNotice('已保存')
      setEditing(false)
      setSelection(null)
    } catch (error) {
      setNotice(error instanceof Error && !(error instanceof DOMException) ? error.message : '无法保存到本机，请检查浏览器存储。')
    } finally {
      setSaving(false)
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
    setPrinting(true)
    document.body.classList.add('printing-journey-journal')
    const cleanUp = () => {document.body.classList.remove('printing-journey-journal');setPrinting(false)}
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

  async function chooseSectionVisual(section: JournalSection, file: File) {
    if (visualRequest.current) return
    const controller = new AbortController()
    visualRequest.current = controller
    setVisualBusy(true)
    setVisualNotice('正在本机读取图片…')
    try {
      const artwork = await prepareImage(file)
      if (controller.signal.aborted) return
      setDraft(current => applyArtwork(current,{sectionId:section.id,layerId:section.id,page:0,scene:section},
        {visual:{kind:'object',objectPlacement:'inline',artwork},artLayout:'auto',resetPosition:true}))
      setSelection(null)
      setVisualNotice('图片已在本机排版。点「保存」保留修改。')
    } catch (error) {
      if (!controller.signal.aborted) setVisualNotice(error instanceof Error && !(error instanceof DOMException)
        ? error.message : '无法读取这张图片，请换一张再试。')
    } finally {
      if (visualRequest.current === controller) {
        visualRequest.current = null
        setVisualBusy(false)
      }
    }
  }

  async function generateSectionVisual(section: JournalSection, direction: string) {
    if (visualRequest.current) return
    const controller = new AbortController()
    visualRequest.current = controller
    setVisualBusy(true)
    setVisualNotice('')
    const id = startWorkflow({ contactId: contact.id, bookTitle: draft.title, chapterTitle: section.title,
      estimate:estimateIllustrations(1,1,[section]) })
    const citations = new Set(section.entries.flatMap(entry => entry.sourceIds ?? (entry.sourceId ? [entry.sourceId] : [])))
    setWorkflowStep(id, 'analysis', 'done', `使用当前章节的 ${section.entries.length} 段正文与 ${citations.size} 条原话引用。`)
    try {
      const background = await getBackground()
      controller.signal.throwIfAborted()
      const visual = await runStoryVisual(section, { id, direction, characterContext: background.visual(section), reference:background.reference(section),signal: controller.signal, onStep: step => setVisualNotice(visualStepLabels[step]) })
      if (controller.signal.aborted) return
      if (!visual) {
        setVisualNotice('这一章暂时没有足够的场景线索，可以在画面补充里描述想画的重点。')
        return
      }
      setDraft(current => applyArtwork(current,{sectionId:section.id,layerId:section.id,page:0,scene:section},
        {visual,artLayout:section.artLayout,resetPosition:true}))
      setVisualNotice('场景已生成。可调整取景和图文位置，点「保存」保留修改。')
    } catch (error) {
      if (!controller.signal.aborted) setVisualNotice(error instanceof Error ? error.message : '生成失败，请查看后台日志。')
    } finally {
      if (visualRequest.current === controller) {
        visualRequest.current = null
        setVisualBusy(false)
      }
    }
  }

  function updateJob(next: JournalJob | null) {
    if(next?.status==='awaiting_selection'&&next.candidates?.length&&presentJob.current?.status!=='awaiting_selection'){
      const options=optionsFor(next.id)
      const workflow=options?.workflow
      if(options&&analysisFingerprint(analysisMessages(conversation,next.range))===options.fingerprint)
        onAnalysis?.({range:next.range,fingerprint:options.fingerprint,events:next.candidates,eventLimit:next.candidateLimit??next.maxEvents})
      if(workflow)setWorkflowStep(workflow,'analysis','running','已找到 '+next.candidates.length+' 件事，等待选择。')
      setShowReview(true)
    }
    presentJob.current = next
    setJob(next)
  }

  function optionsFor(id: string) {
    return jobOptions.current.get(id) ?? readJournalJobOptions(id)
  }

  async function confirmStories(selection:JournalSelection[]){
    if(!job||job.status!=='awaiting_selection'||generationRequest.current||!selection.length)return
    const controller=new AbortController()
    generationRequest.current=controller
    setGenerating(true)
    setGenerationError('')
    try{
      const previous=optionsFor(job.id)
      const fingerprint=analysisFingerprint(analysisMessages(conversation,job.range))
      if(previous&&previous.fingerprint!==fingerprint)throw Error('聊天内容已变化。请取消这份选材任务，重新选择日期。')
      const productionEstimate=estimateChosenStories(selection,job.candidates??[],byId,imageParallel)
      const confirmedAt=Date.now()
      const accepted=await confirmJournalSelection(job.id,selection,controller.signal)
      const images=selection.some(item=>item.mode==='image')
      const workflow=images?previous?.workflow??startWorkflow({contactId:contact.id,jobId:job.id,bookTitle:draft.title,range:job.range}):null
      if(!images&&previous?.workflow){
        setWorkflowStep(previous.workflow,'analysis','done','已选纯文字成册。')
        skipVisualSteps(previous.workflow,'所选故事无需插画。')
      }
      if(workflow)setWorkflowStep(workflow,'analysis','running','已确认 '+selection.length+' 件事，正在写稿。')
      const options={...previous,fingerprint,direction:previous?.direction??'',workflow,productionEstimate,confirmedAt}
      jobOptions.current.set(job.id,options)
      saveJournalJobOptions(job.id,options)
      clearChoices(job.id)
      autoApplyJob.current=job.id
      setShowReview(false)
      updateJob(accepted)
      setPollAgain(n=>n+1)
    }catch(error){
      if(!controller.signal.aborted)setGenerationError(error instanceof Error?error.message:'保存清单失败，可以重试。')
    }finally{
      if(generationRequest.current===controller){generationRequest.current=null;setGenerating(false)}
    }
  }

  async function controlJob(action: 'create' | 'upload' | 'retry' | 'cancel') {
    if (generationRequest.current) return
    if (action === 'create' && (!canRequestDraft || !modelReady || !selectedMessages.length || presentJob.current)) return
    const controller = new AbortController()
    generationRequest.current = controller
    setGenerating(true)
    setNotice('')
    setGenerationError('')
    try {
      let active = presentJob.current
      if (action === 'create') {
        setGenerationProgress('正在准备后台任务…')
        const estimate=initialEstimate??estimateJournal(selectedMessages,reviewFirst,!!priorAnalysis&&reuse,eventLimit??24,withVisuals,imageParallel)
        const startedAt=Date.now()
        const background = await getBackground()
        controller.signal.throwIfAborted()
        active = await createJournalJob(contact, range, selectedMessages.length, controller.signal, background.writing(),reviewFirst,
          reviewFirst&&reuse?priorAnalysis?.events:undefined)
        updateJob(active)
        generationDialog.current?.close()
        if (active.status !== 'uploading') return
        if (!active.received && !optionsFor(active.id)) {
          const workflow = withVisuals ? startWorkflow({ contactId: contact.id, jobId: active.id, bookTitle: draft.title, range }) : null
          const options = { fingerprint: analysisFingerprint(selectedMessages), direction: designDirection, workflow,estimate,startedAt }
          jobOptions.current.set(active.id, options)
          saveJournalJobOptions(active.id, options)
          if (workflow) setWorkflowStep(workflow, 'analysis', 'running', `已选择 ${selectedMessages.length} 条聊天。`)
        }
      }
      if (!active) return
      if (action === 'cancel') {
        const cancelled = await changeJournalJob(active.id, 'cancel', controller.signal)
        if (cancelled.status !== 'cancelled') {
          updateJob(cancelled)
          return
        }
        const workflow = optionsFor(active.id)?.workflow
        if (workflow) {
          setWorkflowStep(workflow, 'analysis', 'skipped', '用户取消了任务。')
          skipVisualSteps(workflow, '分析已取消。')
        }
        clearChoices(active.id)
        setShowReview(false)
        updateJob(null)
        setNotice('已取消后台生成任务。')
        return
      }
      if (action === 'retry') {
        autoApplyJob.current = active.id
        const retried = await changeJournalJob(active.id, 'retry', controller.signal)
        updateJob(retried)
        setPollAgain(value => value + 1)
        const workflow = optionsFor(active.id)?.workflow
        if (workflow) setWorkflowStep(workflow, 'analysis', 'running', '从后台检查点继续处理。')
        return
      }
      const rows = action === 'create' ? selectedMessages : analysisMessages(conversation, active.range)
      const options = optionsFor(active.id)
      if (!rows.length || (options && options.fingerprint !== analysisFingerprint(rows)) || (!options && active.received)) {
        throw new Error('无法确认聊天与上次提交一致。请取消此任务，再用当前档案生成。')
      }
      autoApplyJob.current = active.id
      const reportUpload = (latest: JournalJob) => {
        updateJob(latest)
        setGenerationProgress(`正在准备聊天 ${latest.received.toLocaleString('zh-CN')} / ${rows.length.toLocaleString('zh-CN')}`)
      }
      reportUpload(active)
      updateJob(await submitJournalMessages(active, rows, controller.signal, reportUpload))
    } catch (error) {
      if (controller.signal.aborted) return
      setGenerationError(error instanceof Error ? error.message : '无法提交后台任务，请重试。')
    } finally {
      if (generationRequest.current === controller) {
        generationRequest.current = null
        setGenerating(false)
        setGenerationProgress('')
      }
    }
  }

  function rememberVisualJob(task: StoryVisualJob) {
    liveArt.remember(task)
  }

  async function queueVisuals(book: JournalDraft, sections: JournalSection[], direction: string, force = false) {
    // Re-read before billing, including when an old text job is applied from
    // another tab. A disconnected status endpoint must not trigger new images.
    const {jobs}=await listStoryVisualJobs(contact.id,AbortSignal.timeout(15_000))
    const existing=resolveVisualJobs(jobs,book)
    const claimed=new Set(existing.flatMap(t=>t.sections.filter(s=>
      s.status==='completed'||s.status==='queued'||s.status==='running').map(s=>s.id)))
    const missing=sections.filter(s=>!s.visual&&!s.visualStored&&!s.textOnly&&!claimed.has(s.id))
    if(missing.length!==sections.length)liveArt.reload()
    if(!missing.length)return 0
    const background = await getBackground()
    for (let offset = 0; offset < missing.length; offset += 60) {
      const batch = missing.slice(offset, offset + 60)
      const contexts = batch.map(background.visual)
      const shared = contexts.every(value => value === contexts[0])
      const estimate=estimateIllustrations(batch.length,imageParallel,batch)
      const task = await createStoryVisualJob(contact.id, book.title, direction, batch,
        AbortSignal.timeout(30_000), shared ? contexts[0] : '', force, shared ? undefined : contexts,batch.map(background.reference))
      rememberVisualEstimate(task.id,estimate)
      rememberVisualJob(task)
    }
    return missing.length
  }

  async function controlVisuals(action: 'fill' | 'retry' | 'cancel', task?: StoryVisualJob) {
    if (visualQueueBusy) return
    setVisualQueueBusy(true)
    setVisualError('')
    try {
      if (action === 'fill') {
        const lastTextJob = draft.appliedJobIds?.at(-1)
        const direction = designDirection || (lastTextJob ? optionsFor(lastTextJob)?.direction : '') || ''
        await queueVisuals(draft, unillustrated, direction, true)
      }
      else if (task) rememberVisualJob(await changeStoryVisualJob(task.id, action, AbortSignal.timeout(30_000)))
    } catch (error) {
      setVisualError(error instanceof Error ? error.message : '配图任务操作失败，请稍后重试。')
    } finally {
      setVisualQueueBusy(false)
    }
  }

  async function applyJob(completed: JournalJob) {
    if (generationRequest.current || editing) return
    const latest = readJournalDraft(contact.id, demo)
    if (latest?.appliedJobIds?.includes(completed.id) || draft.appliedJobIds?.includes(completed.id)) {
      if (latest?.appliedJobIds?.includes(completed.id)) {
        storageRevision.current = latest.updatedAt
        setDraft(current => carryStoredVisuals(latest, current))
        setHasDraft(hasEditedContent(latest))
      }
      updateJob(null)
      setNotice('已应用此任务的初稿。')
      return
    }
    const result = completed.result
    if (!isJournalDraft(result?.draft)) {
      setGenerationError('后台任务未返回可用的书稿。')
      return
    }
    const controller = new AbortController()
    generationRequest.current = controller
    setGenerating(true)
    setGenerationError('')
    setNotice('')
    const options = optionsFor(completed.id)
    const restoring=canRestoreBatch&&job?.id===completed.id
    const workflow = restoring?null:options?.workflow??(result.selection?.some(s=>s.mode==='image')?
      startWorkflow({contactId:contact.id,jobId:completed.id,bookTitle:draft.title,range:completed.range}):null)
    const imageEvents=result.selection&&new Set(result.selection.filter(s=>s.mode==='image').map(s=>s.eventId))
    const previous = latest ? carryStoredVisuals(latest, draft) : draft
    const append = hasEditedContent(previous)
    const includedEvents = collectedEventIds(contact.id, previous.sections, result.events ?? [])
    const sections = result.draft.sections
      .map((section,index) => ({ ...section, id: restoring&&shownVisualJob ? shownVisualJob.sections[index].id : 'draft-'+completed.id+'-'+(index+1),
        ...(imageEvents&&{textOnly:!section.eventIds?.some(id=>imageEvents.has(id))}) }))
      .filter(section => !section.eventIds?.some(id => includedEvents.has(id)) &&
        (!append||!previous.sections.some(old=>old.id===section.id)))
    const appliedJobIds = [...(previous.appliedJobIds ?? []), completed.id]
    const book: JournalDraft = !sections.length ? { ...previous, appliedJobIds } : append ? {
      ...previous, appliedJobIds,
      closingNote: previous.closingNote || result.draft.closingNote,
      sections: [...previous.sections, ...sections],
    } : {
      ...result.draft, sections, appliedJobIds, theme: previous.theme, paperStock: previous.paperStock,
      artwork: previous.artwork, placements: previous.placements, jacket: previous.jacket, coverNotes: previous.coverNotes,
      ...(pendingJacket(storageKey) ? { coverTitle: previous.coverTitle } : {}),
    }
    let persisted = false
    function persist() {
      try {
        persistBook(book)
        persisted = true
      } catch {
        persisted = false
      }
    }
    try {
      persist()
      setDraft(book)
      updateJob(null)
      if (sections.length) {
        setHasDraft(true)
        const firstPage = paginateDraft(book, demo, bounds).findIndex(page => page.sections.some(part => part.sectionId === sections[0].id))
        turnPage(append || workflow ? firstPage + 1 : 0)
      }
      if (Array.isArray(result.events)) {
        const rows = analysisMessages(conversation, completed.range)
        const fingerprint = analysisFingerprint(rows)
        if (options?.fingerprint === fingerprint) {
          onAnalysis?.({ range: completed.range, fingerprint, events: result.events, eventLimit: result.eventLimit })
        }
      }
      if (!sections.length) {
        if (workflow) {
          setWorkflowStep(workflow, 'analysis', 'done', '识别出的事件已写入回忆册。')
          skipVisualSteps(workflow, '没有需要排版的新章节。')
        }
        setNotice('这段聊天里的事件已写入回忆册。')
        return
      }
      if(restoring){
        liveArt.reload()
        setNotice(persisted?'已恢复本批书稿，正在载入已有插画。':'书稿尚未保存，请先腾出浏览器存储空间。')
        return
      }
      if (workflow) {
        updateWorkflow(workflow, { bookTitle: book.title })
        setWorkflowStep(workflow, 'analysis', 'done', `已写成 ${sections.length} 个新章节。`)
        if (!persisted) {
          skipVisualSteps(workflow, '书稿保存后可以提交后台配图。')
          setNotice('章节已生成，请先保存书稿，再补生成配图。')
          return
        }
        const illustrated=sections.filter(s=>!s.textOnly)
        if(!illustrated.length){
          skipVisualSteps(workflow,'新增故事仅保留文字。')
          setNotice('已保存文字章节。')
          return
        }
        const submitted=await queueVisuals(book, illustrated, options?.direction ?? '', !!imageEvents)
        if(!submitted){
          skipVisualSteps(workflow,'已找到对应的配图任务，直接同步。')
          setNotice('文字已保存，正在同步已有插画，无需重新生成。')
          return
        }
        skipVisualSteps(workflow, '本批配图可在「后台配图任务」查看。')
      }
      setNotice(persisted ? workflow ? '文字已保存，插画会在后台并行生成。' :
        append ? '新章节已追加到回忆册。' : '初稿已生成并保存。' : '书稿已生成，浏览器未能保存。')
    } catch (error) {
      if (workflow) skipVisualSteps(workflow, '配图提交中断，可从回忆册补生成。')
      setNotice(`${persisted ? '已保存生成的文字。' : '浏览器未能保存当前书稿。'}${error instanceof Error ? error.message : '配图任务提交中断。'}`)
    } finally {
      generationRequest.current = null
      setGenerating(false)
      setGenerationProgress('')
    }
  }

  const byId = useMemo(() => new Map(conversation.map((message) => [message.id, message])), [conversation])
  const allPages = [null, ...pages]
  const start = Math.floor(Math.min(index, allPages.length - 1) / width) * width
  const visible = allPages.slice(start, start + width)
  const activeSection = (allPages[Math.min(index, allPages.length - 1)] ?? visible[1])?.sectionId
  useEffect(() => {
    if (!editing && artworkReady) saveBookmark(storageKey, index, activeSection)
  }, [storageKey, index, activeSection, editing, artworkReady])
  const leftNumber = visible[0]?.number ?? (demo ? 8 : 1)
  const rightNumber = visible.at(-1)?.number ?? leftNumber
  const number = (value: number) => String(value).padStart(2, '0')
  const editor = editing ? { selection, select: selectPaperObject, place: placePaperObject, remove: removePaperObject, writeNote } : undefined
  const selectedArt=visible.flatMap(page=>page?.sections.flatMap(part=>part.artId&&chapterArtId(part.artId)===selection?.id?[{part,page}]:[])??[])[0]
  async function applyPageArt(update:Parameters<typeof applyArtwork>[2]){
    if(!artTarget)return
    const next=applyArtwork(draft,artTarget,update)
    if(!editing){
      checkBookRevision()
      await storeChangedArt(storageKey,draft,next)
      checkBookRevision()
      persistBook(next)
      releaseRemovedArt(storageKey,draft,next)
      setHasDraft(true)
    }
    setDraft(next)
    setSelection(null)
    const destination=paginateDraft(next,demo,bounds).findIndex(p=>p.sections.some(s=>s.artId===artTarget.layerId))
    if(destination>=0)turnPage(destination+1)
    setArtTarget(undefined)
    setNotice(editing?'已应用到书稿，保存后生效。':'本页插画已保存。')
  }
  return (
    <section className="journey-journal" aria-label={draft.title}>
      {artTarget&&<PageArtDialog target={artTarget} layer={getIllustration(draft,artTarget)} storageKey={storageKey}
        contactId={contact.id} bookTitle={draft.title} getBackground={getBackground} editing={editing}
        imageReady={imageReady===true} modelReady={modelReady===true} close={()=>setArtTarget(undefined)} apply={applyPageArt}/>}
      <header className="journal-toolbar">
        <h1>{draft.title || '回忆册'}</h1>
        <div className="journal-toolbar__controls">
          <button type="button" onClick={onBackground}>人物背景</button>
          {editing ? <>
            <button type="button" disabled={saving} onClick={cancel}>取消</button>
            <button type="button" className="journal-primary" disabled={visualBusy || saving} onClick={() => void save()}>保存</button>
          </> : <>
            <button type="button" disabled={generating || !artworkReady} onClick={() => {
              baseline.current = draft
              setEditing(true)
              setSourcePage(null)
              setSelectedSection(visible[0]?.sectionId ?? 'cover')
              setNotice('')
            }}>
              <BookmarkIcon name="edit" />编辑
            </button>
            <button type="button" className="journal-primary" disabled={generating || !artworkReady || layers.some(section => section.visual && !bounds.has(section.id))}
              onClick={() => { setSourcePage(null); setExportPage(!start && visible.length > 1 ? 1 : start) }}><BookmarkIcon name="upload" />导出</button>
          </>}
        </div>
      </header>
      {exportPage !== null && <JournalExport initial={exportPage} pages={allPages} draft={draft} demo={demo}
        onClose={() => setExportPage(null)} onPrint={printJournal} />}
      {(notice || job || shownVisualJob || visualError || liveArt.attachmentError || (canRequestDraft && !editing)) && <div className="journal-model">
        {canRequestDraft && !editing && <>
          {!job && !generationProgress && <p>{analysisBusy ? '好友档案正在分析聊天。' : modelReady === null ? '正在检查文本模型。' :
            modelReady ? hasDraft ? '可以选择其他日期，为这本回忆册追加新章节。' : '先选择聊天日期，再生成回忆册初稿。' :
              <>在<a href="#settings">设置</a>中配置模型 API 后可生成初稿。当前可以编辑本地聊天摘录。</>}</p>}
          {!job && !generating && <button type="button" className="button" disabled={!modelReady || analysisBusy} onClick={() => {
            setGenerationError('')
            setWithVisuals(imageReady === true)
            setReuse(true)
            setPlanning(true)
            reuseCheck.current?.abort()
            const request = new AbortController()
            reuseCheck.current = request
            setCheckingReuse(true)
            setEventLimit(undefined)
            void readGenerationPlan(AbortSignal.any([request.signal, AbortSignal.timeout(6000)]))
              .then(plan => { if (!request.signal.aborted) {setEventLimit(plan.maxEvents);setImageParallel(plan.imageConcurrency)} })
              .catch(() => {})
              .finally(() => { if (!request.signal.aborted) setCheckingReuse(false) })
            generationDialog.current?.showModal()
          }}>
            {hasDraft ? '选择日期，新增章节' : 'AI 生成初稿'}
          </button>}
        </>}
        {job && <div className="journal-job" aria-label="回忆册生成任务">
          <p role="status">{job.range.start} 至 {job.range.end} · {generationProgress || journalJobLabel(job)}
            {job.error && <span className="journal-job__detail">{job.error}</span>}
          </p>
          {job.status === 'running' && !!job.total && <progress aria-label="当前阶段进度" value={job.completed ?? 0} max={job.total} />}
          <div className="journal-generation__actions">
            {job.status==='awaiting_selection'&&<button className="button accent-button" type="button" disabled={generating||editing}
              onClick={()=>{setGenerationError('');setShowReview(true)}}>查看选材清单 · {job.candidates?.length??job.candidateCount}</button>}
            {job.status === 'uploading' && <button className="button" type="button" disabled={generating}
              onClick={() => void controlJob('upload')}>继续准备聊天</button>}
            {(job.status === 'partial' || job.status === 'failed') && <button className="button" type="button" disabled={generating}
              onClick={() => void controlJob('retry')}>重试任务</button>}
            {job.status === 'completed' && <button className="button accent-button" type="button" disabled={editing || generating}
              onClick={() => void applyJob(job)}>{canRestoreBatch?'恢复书稿和已有插画':optionsFor(job.id)?.workflow ? '应用初稿并生成版式' : '应用初稿'}</button>}
            {job.status !== 'completed' && <button className="button" type="button" disabled={generating}
              onClick={() => void controlJob('cancel')}>取消任务</button>}
          </div>
        </div>}
        {(job || generationProgress) && <p>{!job && <span role="status">{generationProgress} </span>}
          <a href="#settings/workflow-log" target="_blank" rel="noopener">在新标签页查看后台日志</a>
        </p>}
        {shownVisualJob && <div className="journal-job" aria-label="章节配图任务">
          <p role="status">{loadingBatch?'正在载入已有插画':visualJobStateLabel[shownVisualJob.status]} · 已生成 {shownVisualJob.completed} / {shownVisualJob.total} 张
            {shownVisualJob.completed>0 && <> · 本批已载入 {inBook.size} 张</>}
            {!!awaitingBatch && <> · {awaitingBatch} 张待载入书稿</>}
            {pendingArt.length>awaitingBatch && <> · 其他批次待载入 {pendingArt.length-awaitingBatch} 张</>}
            {visualQueueSummary(shownVisualJob)}
            {!!shownVisualJob.skipped && <> · 旧任务跳过 {shownVisualJob.skipped} 章</>}
            {shownVisualJob.failed > 0 && <> · {shownVisualJob.failed} 章失败</>}
          </p>
          {loadingBatch ? <progress aria-label="已载入书稿" value={inBook.size} max={inBook.size+awaitingBatch}/> :
            <progress aria-label="章节配图进度" value={shownVisualJob.completed + (shownVisualJob.skipped ?? 0) + shownVisualJob.failed}
              max={shownVisualJob.total} />}
          <div className="journal-generation__actions">
            <a href="#settings/workflow-log">查看后台日志</a>
            {firstIllustration>=0&&<button type="button" className="button" onClick={()=>turnPage(firstIllustration+1)}>查看本批首张</button>}
            {shownVisualJob.completed>0&&<button type="button" className="button" disabled={visualQueueBusy||generating}
              onClick={()=>{liveArt.reload();setVisualRetry(n=>n+1);setVisualError('')}}>同步已有插画</button>}
            {isVisualJobActive(shownVisualJob) && <a href="#settings/generation-limits" target="_blank" rel="noopener">调整并发数</a>}
            {isVisualJobActive(shownVisualJob) ? <button type="button" className="button" disabled={visualQueueBusy}
              onClick={() => void controlVisuals('cancel', shownVisualJob)}>停止后台配图</button> :
              retryJob && <button type="button" className="button" disabled={visualQueueBusy}
                onClick={() => void controlVisuals('retry', shownVisualJob)}>继续未完成配图</button>}
          </div>
        </div>}
        {!editing && !generating && !activeVisualJob && visualJobsLoaded && canRequestDraft && hasDraft && imageReady === true && unillustrated.length > 0 &&
          <div className="wj-fill"><button type="button" className="button" disabled={visualQueueBusy || !artworkReady || liveArt.offline}
            onClick={() => void controlVisuals('fill')}>补生成 {unillustrated.length} 章配图</button>
            <small>{formatWorkEstimate(estimateIllustrations(unillustrated.length,imageParallel,unillustrated))}</small></div>}
        {liveArt.offline && <p role="status">配图进度暂时断开，正在自动重连。</p>}
        {(visualError || liveArt.attachmentError) && <p className="journal-generation__error" role="alert">{visualError || liveArt.attachmentError} <button type="button" className="button" onClick={() => {
          setVisualError('')
          liveArt.reload()
          setVisualRetry(value => value + 1)
        }}>重新载入配图</button></p>}
        {generationError && <p className="journal-generation__error" role="alert">{generationError}</p>}
        {notice && <output role="status">{notice}{notice.includes('视觉工作流') && <> <a href="#settings/workflow-log">查看后台日志</a></>}</output>}
      </div>}
      {job?.status==='awaiting_selection'&&showReview&&!editing&&imageReady!==null&&
        <StoryReview key={job.id} job={job} book={draft} byId={byId} images={imageReady} preferImage={!!optionsFor(job.id)?.workflow} parallel={imageParallel}
          busy={generating} close={()=>setShowReview(false)} error={generationError} submit={selection=>void confirmStories(selection)}/>}
      <dialog className="panel journal-generation" ref={generationDialog} onClose={()=>setPlanning(false)}
        aria-labelledby="journal-generation-title">
        <form onSubmit={(event) => { event.preventDefault(); if (!checkingReuse) void controlJob('create') }}>
          <h2 id="journal-generation-title">选择聊天日期</h2>
          <div className="wj-review-mode" role="group" aria-label="选材方式">
            <button type="button" disabled={generating} aria-pressed={reviewFirst} onClick={()=>setReviewFirst(true)}><b>先看选材清单</b><small>AI 找故事，你决定写哪些、画哪些</small></button>
            <button type="button" disabled={generating} aria-pressed={!reviewFirst} onClick={()=>setReviewFirst(false)}><b>一键生成</b><small>自动选材、写作和排版</small></button>
          </div>
          <p>{reviewFirst&&reuse&&priorAnalysis?'已在本机找到这个日期范围的故事。确认清单后才会把所选素材发给模型写稿。':
            '所选聊天会分批发给已配置的模型。'+(reviewFirst?'确认清单后才会写稿和配图。':'初稿可在后台继续生成。')}</p>
          <p>选材和写作会参考当时已有的相关记忆。你可以在<a href={'#portraits/'+encodeURIComponent(contact.id)} target="_blank" rel="noopener">人物画像</a>中分别设置哪些记录用于日记或配图。</p>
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
          {reviewFirst&&priorAnalysis&&<label className="wj-reuse"><input type="checkbox" checked={reuse} disabled={generating}
            onChange={e=>setReuse(e.target.checked)}/>复用已整理的 {priorAnalysis.events.length} 件事，跳过 AI 筛选。取消勾选可重新选材。</label>}
          <fieldset className="journal-generation__visual">
            <legend>{reviewFirst?'清单默认选项，可逐项调整':'生成方式'}</legend>
            <label><input type="radio" name="visual-mode" disabled={generating} checked={!withVisuals} onChange={() => setWithVisuals(false)} />仅生成文字</label>
            <label><input type="radio" name="visual-mode" disabled={generating || imageReady !== true} checked={withVisuals}
              onChange={() => setWithVisuals(true)} />生成图文版式</label>
            {imageReady !== true ? <p>在<a href="#settings">设置</a>中配置生图 API 后可生成场景插画。</p> :
              withVisuals && <>
                <p>生图会使用已允许的历史人物线索。启用角色参考后，符合故事日期的漫画定稿也会发给生图服务。</p>
                <p>{characterContext.replace('/self', '').replace('好友/other', '好友')}</p>
                <button className="button" type="button" onClick={onBackground}>修改人物背景</button>
                <label className="journal-generation__direction">视觉方向（可留空）
                  <input value={designDirection} disabled={generating} maxLength={240} onChange={event => setDesignDirection(event.target.value)}
                    placeholder="例如：蓝灰色调，保留铅笔笔触" />
                </label>
              </>}
          </fieldset>
          {initialEstimate && <div className="wj-estimate" aria-live="polite">
            <b>{reviewFirst?'选材阶段':'一键生成'} · {formatWorkEstimate(initialEstimate)}</b>
            <small>{reviewFirst?'选定故事后再估算写作和配图。':'故事数和配图数按本次选区估算。'}模型用量以服务商账单为准。</small>
          </div>}
          {generationError && <p className="journal-generation__error" role="alert">{generationError}</p>}
          {generationProgress && <p className="journal-generation__count" role="status">{generationProgress}
            {withVisuals && <> <a href="#settings/workflow-log" target="_blank" rel="noopener">在新标签页查看后台日志</a></>}
          </p>}
          <div className="journal-generation__actions">
            <button type="button" className="button" onClick={() => generationDialog.current?.close()}>
              {generating ? '关闭' : '取消'}
            </button>
            <button type="submit" className="button accent-button" disabled={generating || analysisBusy || !selectedMessages.length || checkingReuse}>
              {generating ? '正在准备…' : reviewFirst&&checkingReuse?'正在检查已有清单…':reviewFirst?reuse&&priorAnalysis?'打开已有清单':'生成选材清单':withVisuals ? hasDraft ? '新增图文章节' : '生成图文初稿' : hasDraft ? '新增章节' : '生成初稿'}
            </button>
          </div>
        </form>
      </dialog>
      <div className={'journal-workspace' + (editing ? ' journal-workspace--editing' : '')}>
        <div className="journal-reader">
          <div className={'journal-spread' + (single || visible.length === 1 ? ' journal-spread--single' : '')}>
            {visible.map((page) => {
              if (!page) return <CoverPage key="cover" draft={draft} demo={demo} editor={editor} />
              return <StoryPage key={page.id} page={page} sourceLookup={byId} placements={draft.placements} editor={editor} theme={draft.theme}
                contact={contact} sourcePage={sourcePage} onOpenChat={openChat} onCloseSources={() => setSourcePage(null)}
                onSources={(partId, sources) => {
                  if (sources.length === 1) { openChat(sources[0].id); return }
                  setSourcePage(sourcePage === partId ? null : partId)
                }}
              />
            })}

          </div>
          <div className="wj-page-tools" aria-label="逐页插画">
            {visible.map(page=>page&&<div key={page.id}>
              {page.sections.map(part=><button key={part.id} type="button" disabled={generating||visualBusy||saving||!artworkReady}
                title={part.title} onClick={()=>{setSourcePage(null);setArtTarget(pageTarget(draft,part,page.number))}}>
                <BookmarkIcon name="edit"/><span>第 {page.number} 页{page.sections.length>1?' · '+part.title:''}</span>
                <b>{part.visual?'AI 改图':'添加插画'}</b></button>)}
            </div>)}
          </div>
          <nav className="journal-pagination" aria-label="回忆册翻页">
            <button type="button" disabled={!start} onClick={() => turnPage(start - width)}><span aria-hidden="true">‹</span>上一页</button>
            <span aria-live="polite">{number(leftNumber)}{rightNumber !== leftNumber && '–' + number(rightNumber)}</span>
            <button type="button" disabled={start + width >= allPages.length} onClick={() => turnPage(start + width)}>下一页<span aria-hidden="true">›</span></button>
          </nav>
        </div>
        {editing && <JournalEditor draft={draft} characterContext={characterContext} onChange={(next) => { setDraft(next); setSelection(null) }} onDesignChange={changeDesign}
          onEditArt={selectedArt?()=>setArtTarget(pageTarget(draft,selectedArt.part,selectedArt.page.number)):undefined}
          selected={selectedSection} setSelected={setSelectedSection} selection={selection} resetSelected={resetSelected}
          restoreDecorations={restoreDecorations} visualBusy={visualBusy} visualNotice={visualNotice}
          onGenerateVisual={generateSectionVisual} onChooseVisual={chooseSectionVisual} />}
      </div>
      {(exportPage!==null||printing)&&createPortal(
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
