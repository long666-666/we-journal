import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { ArrowRight, Bookmark, Check, ChevronDown, Ellipsis, ImagePlus, LayoutGrid, List, X } from 'lucide-react'
import type { Archive } from '../../domain/types'
import { Avatar } from '../overview/Overview'
import { jacketNames, type Jacket } from '../journal/draft'
import { prepareImage } from '../journal/JournalDesign'
import { getBooks, saveJacket, styles, type ShelfBook } from './books'
import { BookCover } from './BookCover'
import './library.css'
import './library-dialog.css'

type Props = { archive: Archive; demo: boolean; onImport: () => void; onOpenJournal: (id: string) => void }
type Sort = 'updated' | 'read' | 'chapters' | 'name'

function JacketDialog({ book, close, saved }: { book: ShelfBook; close: () => void; saved: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [title, setTitle] = useState(book.title.slice(0, 18))
  const [jacket, setJacket] = useState<Jacket | undefined>(book.chosen)
  const [artwork, setArtwork] = useState(book.artwork)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => { dialog.current?.showModal() }, [])
  async function chooseFile(file: File) {
    setBusy(true)
    setError('')
    try {
      setArtwork(await prepareImage(file))
      setJacket(undefined)
    } catch {
      setError('图片读取失败，请选择 12 MB 以内的 PNG、JPEG 或 WebP。')
    } finally { setBusy(false) }
  }
  function chooseStyle(next: Jacket) {
    setArtwork(undefined)
    setJacket(next)
    setError('')
  }
  return <dialog className="jacket-dialog" ref={dialog} onClose={close} aria-labelledby="jacket-title">
    <form onSubmit={event => {
      event.preventDefault()
      if (!title.trim() || busy) return
      try {
        saveJacket(book, { coverTitle: title.trim(), jacket: artwork ? undefined : jacket ?? book.style, artwork })
        saved()
      } catch { setError('封面未保存。请检查本机存储空间，或换一张更小的图片。') }
    }}>
      <header><h2 id="jacket-title">编辑封面</h2><button type="button" onClick={close} aria-label="关闭"><X size={20}/></button></header>
      <div className="jacket-dialog__body">
        <div className="jacket-preview"><BookCover title={title} artwork={artwork} style={jacket ?? book.style}/></div>
        <div className="jacket-fields">
          <label>封面书名<input value={title} required maxLength={18} onChange={event => setTitle(event.target.value)} /></label>
          <fieldset disabled={busy}><legend>选择插画</legend>
            <div className="jacket-choices">{styles.map(style =>
              <button key={style} type="button" title={jacketNames[style]} aria-label={jacketNames[style]}
                aria-pressed={!artwork && style === (jacket ?? book.style)} onClick={() => chooseStyle(style)}>
                <span data-style={style} className="shelf-cover" />
                {!artwork && style === (jacket ?? book.style) && <Check size={16}/>}
              </button>)}</div>
          </fieldset>
          <label className="jacket-upload"><ImagePlus size={17}/>{busy ? '正在读取…' : '用自己的图片'}
            <input type="file" disabled={busy} accept="image/png,image/jpeg,image/webp" onChange={event => {
              const file = event.target.files?.[0]
              if (file) void chooseFile(file)
              event.target.value = ''
            }}/>
          </label>
          {error && <p role="alert">{error}</p>}
        </div>
      </div>
      <footer><button type="button" onClick={close}>取消</button>
        <button type="submit" disabled={!title.trim() || busy}>保存封面</button></footer>
    </form>
  </dialog>
}

export default function Library({ archive, demo, onOpenJournal, onImport }: Props) {
  const [sort, setSort] = useState<Sort>('updated')
  const [list, setList] = useState(false)
  const [edit, setEdit] = useState<ShelfBook>()
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    const refresh = (event: StorageEvent) => {
      if (!event.key || event.key.startsWith('wejourney.journal.')) setRevision(n => n + 1)
    }
    window.addEventListener('storage', refresh)
    return () => window.removeEventListener('storage', refresh)
  }, [])
  const books = useMemo(() => getBooks(archive, demo), [archive, demo, revision])
  const ordered = [...books].sort((a, b) =>
    sort === 'name' ? a.contact.name.localeCompare(b.contact.name, 'zh-CN') :
    sort === 'chapters' ? b.chapters - a.chapters :
    sort === 'read' ? b.readAt - a.readAt : b.updated - a.updated)
  const latest = books.reduce<ShelfBook | undefined>((recent, book) => !recent || book.readAt > recent.readAt ? book : recent, undefined)
  const hero = latest?.readAt ? latest : [...books].sort((a, b) => b.updated - a.updated).find(book => book.chapters) ?? latest
  return <section className="library-page">
    <section className="library-hero">
      <div>
        <span className="library-hero__flag"><Bookmark size={18} fill="currentColor" strokeWidth={1.5}/>
          {hero?.readAt ? '上次读到' : hero?.chapters ? '最近更新' : '回忆从这里开始'}</span>
        <h2 style={{ '--title-length': Math.max(8, Array.from(hero?.title ?? '').length) } as CSSProperties}>
          {hero?.title ?? '写下你们的故事'}</h2>
        <p>{hero ? '与' + hero.contact.name + (hero.chapter ? ' · 第 ' + hero.chapter + ' 章' :
          hero.chapters ? ' · 共 ' + hero.chapters + ' 章' : ' · 聊天摘录') : '导入一段私聊，制作第一本回忆册。'}</p>
        <button type="button" onClick={() => hero ? onOpenJournal(hero.contact.id) : onImport()}>
          {hero ? hero.readAt ? '继续阅读' : '翻开回忆册' : '导入聊天'}<ArrowRight size={18}/></button>
      </div>
    </section>
    {!!books.length && <>
      <div className="shelf-tools">
        <h2>全部书册</h2>
        <div className="shelf-sort">
          <select aria-label="书册排序" value={sort} onChange={event => setSort(event.target.value as Sort)}>
            <option value="updated">最近更新</option><option value="read">最近阅读</option>
            <option value="chapters">章节最多</option><option value="name">好友姓名</option>
          </select><ChevronDown size={16}/>
        </div>
        <div className="shelf-views">
          <button aria-label="网格视图" title="网格视图" aria-pressed={!list} onClick={() => setList(false)}><LayoutGrid size={21}/></button>
          <button aria-label="列表视图" title="列表视图" aria-pressed={list} onClick={() => setList(true)}><List size={22}/></button>
        </div>
      </div>
      <div className={list ? 'shelf shelf--list' : 'shelf'}>
        {ordered.map(book => <article key={book.key} className="shelf-book" data-current={book.key === hero?.key}>
          <button type="button" className="shelf-open" onClick={() => onOpenJournal(book.contact.id)}
            title={book.title} aria-label={'翻开' + book.contact.name + '的回忆册 · ' + book.title}>
            <BookCover title={book.title} artwork={book.artwork} style={book.style} />
            {list && <strong>{book.title}</strong>}
            <span className="shelf-details">
              <Avatar contact={book.contact} size={36}/>
              <b title={book.contact.name}>{book.contact.name}</b>
              <small>{book.chapters ? book.chapters + ' 章' : '摘录'}</small>
            </span>
          </button>
          <button type="button" className="shelf-more" aria-label={'编辑' + book.contact.name + '的封面'} title="编辑封面"
            onClick={() => setEdit(book)}><Ellipsis size={21}/></button>
        </article>)}
      </div>
    </>}
    {edit && <JacketDialog book={edit} close={() => setEdit(undefined)} saved={() => {
      setRevision(n => n + 1)
      setEdit(undefined)
    }}/>}
  </section>
}
