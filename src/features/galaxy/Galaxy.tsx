import { useMemo, useState } from 'react';
import { ArrowRight, ChevronRight } from 'lucide-react';
import { contactMetrics } from '../../domain/contactMetrics';
import type { Archive, Contact, Message } from '../../domain/types';
import { BookCover } from '../library/BookCover';
import { getBooks, type ShelfBook } from '../library/books';
import GalaxyMap from './GalaxyMap';
import { formatStreak } from './metrics';
import './galaxy.css';

interface Props {
  archive: Archive;
  demo: boolean;
  selectedId: string;
  onSelect: (id: string) => void;
  onOpenContact: (id: string) => void;
  onOpenJournal: (id: string) => void;
}

function Avatar({ contact }: { contact: Contact }) {
  const [failed, setFailed] = useState(false);
  return (
    <div className="wj-galaxy-avatar" aria-hidden="true">
      {contact.avatar && !failed ? <img src={contact.avatar} alt="" onError={() => setFailed(true)} /> : contact.name.trim().slice(0, 1)}
    </div>
  );
}

function Portrait({ url, name }: { url?: string; name: string }) {
  const [failed, setFailed] = useState(false);
  if (!url || failed) return <p className="wj-galaxy-no-portrait">暂无画像</p>;
  return <img className="wj-galaxy-portrait" src={url} alt={`${name}的漫画画像`} onError={() => setFailed(true)} />;
}

function ContactPanel({ book, messages, onOpenContact, onOpenJournal }: {
  book: ShelfBook;
  messages: Message[];
  onOpenContact: () => void;
  onOpenJournal: () => void;
}) {
  const { contact } = book;
  const statistics = useMemo(() => contactMetrics(messages), [messages]);
  const affinity = typeof contact.affinity === 'number' && Number.isFinite(contact.affinity)
    ? Math.min(100, Math.max(0, Math.round(contact.affinity)))
    : null;

  return (
    <aside className="wj-galaxy-details" aria-label={`${contact.name}的档案摘要`}>
      <div className="wj-galaxy-identity">
        <Avatar contact={contact} key={contact.avatar ?? contact.id} />
        <div className="wj-galaxy-identity-name">
          <h2>{contact.name}</h2>
          <div className="wj-galaxy-affinity">
            好感度 {affinity === null ? <span className="wj-galaxy-stat-missing">暂无</span> : `${affinity} / 100`}
          </div>
          {affinity !== null && <progress value={affinity} max={100} aria-label="好感度" />}
        </div>
      </div>

      <dl className="wj-galaxy-stat-grid">
        <div><dt>聊天数</dt><dd>{statistics.count.toLocaleString('zh-CN')} 条</dd></div>
        <div><dt>时间跨度</dt><dd>{statistics.span ? `${statistics.span.toLocaleString('zh-CN')} 天` : '—'}</dd></div>
        <div>
          <dt>最长连续聊天</dt>
          <dd>{statistics.peak ? `${statistics.peak} 天` : '—'}</dd>
          {statistics.peak > 0 && <span title={`${new Date(statistics.start).toISOString().slice(0, 10)} 至 ${new Date(statistics.end).toISOString().slice(0, 10)}`}>{formatStreak(statistics.start, statistics.end)}</span>}
        </div>
        <div><dt>高频词</dt><dd className="wj-galaxy-keywords" title={statistics.words.join(' · ')}>{statistics.words.join(' · ') || '—'}</dd></div>
      </dl>

      <section className="wj-galaxy-portrait-section" aria-label="AI 画像">
        <h3>AI 画像</h3>
        <Portrait url={contact.portrait} name={contact.name} key={contact.portrait ?? contact.id} />
      </section>

      <button className="wj-galaxy-book" type="button" onClick={onOpenJournal}>
        <span className="wj-galaxy-cover"><BookCover title={book.title} style={book.style} artwork={book.artwork} /></span>
        <span><small>回忆册{book.chapters > 0 && ' · ' + book.chapters + ' 章'}</small><strong>{book.title}</strong></span>
        <ChevronRight className="wj-galaxy-book-arrow" size={19} aria-hidden="true" />
      </button>

      <button className="wj-galaxy-open" type="button" onClick={onOpenContact}>进入档案主页 <ArrowRight size={18} aria-hidden="true" /></button>
    </aside>
  );
}

export default function Galaxy({ archive, demo, selectedId, onSelect, onOpenContact, onOpenJournal }: Props) {
  const books = useMemo(() => getBooks(archive, demo), [archive, demo]);
  const contacts = useMemo(() => books.map(book => book.contact), [books]);
  const active = books.find(book => book.contact.id === selectedId) ?? books[0];
  const messages = useMemo(() => archive.messages.filter(message => message.contactId === active?.contact.id), [archive.messages, active]);

  return (
    <div className="wj-galaxy">
      <GalaxyMap contacts={contacts} activeId={active?.contact.id} onSelect={onSelect} />
      {active ? (
        <ContactPanel key={active.contact.id} book={active} messages={messages}
          onOpenContact={() => onOpenContact(active.contact.id)} onOpenJournal={() => onOpenJournal(active.contact.id)} />
      ) : <aside className="wj-galaxy-details wj-galaxy-empty">导入一段私聊后，联系人就会出现在星图里。</aside>}
    </div>
  );
}
