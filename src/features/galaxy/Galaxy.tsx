import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, ChevronRight, X } from 'lucide-react';
import { contactMetrics } from '../../domain/contactMetrics';
import { buildGalaxyModel, type GalaxyModel } from '../../domain/galaxyModel';
import type { Archive, Contact, Message } from '../../domain/types';
import { BookCover } from '../library/BookCover';
import { getBooks, type ShelfBook } from '../library/books';
import { createJournalDraft, readJournalDraft } from '../journal/draft';
import { CharacterStudio, useCharacterArt } from '../portraits/CharacterStudio';
import GalaxyMap from './GalaxyMap';
import { formatStreak } from './metrics';
import './galaxy.css';
import './galaxy-scenes.css';

interface Props {
  archive: Archive;
  demo: boolean;
  selectedId: string;
  onSelect: (id: string) => void;
  onOpenContact: (id: string) => void;
  onOpenJournal: (id: string) => void;
  genderSummary?: (id:string) => string;
  onChapter: (chapterId: string) => void;
}

export interface GalaxyChapter {
  id: string;
  title: string;
  month?: string;
}

function journalChapters(book: ShelfBook): GalaxyChapter[] {
  const draft = readJournalDraft(book.contact.id, book.demo)
    ?? (book.demo ? createJournalDraft(book.contact, [], true) : undefined);
  if (!draft) return [];
  return draft.sections
    .filter(section => section.id !== 'local-excerpts')
    .map(section => {
      const firstDate = section.entries.map(entry => entry.date).find(value => /^\d{4}-\d{2}/.test(value));
      return {
        id: section.id,
        title: section.title,
        ...(firstDate ? { month: firstDate.slice(0, 7) } : {}),
      };
    });
}

function Avatar({ contact }: { contact: Contact }) {
  const [failed, setFailed] = useState(false);
  return (
    <div className="wj-galaxy-avatar" aria-hidden="true">
      {contact.avatar && !failed ? <img src={contact.avatar} alt="" onError={() => setFailed(true)} /> : contact.name.trim().slice(0, 1)}
    </div>
  );
}

function ContactPanel({ book, messages, onOpenContact, onOpenJournal, demo, base, model, onDismiss, topic, onTopic }: {
  demo:boolean;
  base:string;
  book: ShelfBook;
  messages: Message[];
  onOpenContact: () => void;
  onOpenJournal: () => void;
  model: GalaxyModel;
  onDismiss: () => void;
  topic: string | null;
  onTopic: (value: string | null) => void;
}) {
  const { contact } = book;
  const art = useCharacterArt(contact.id, demo);
  const statistics = useMemo(() => contactMetrics(messages), [messages]);
  const star = model.byId.get(contact.id);
  const neighbors = model.neighbors.get(contact.id) ?? [];
  const sharedTopics = [...new Set(neighbors.flatMap(item => item.topics))].slice(0, 6);
  const peers = topic ? neighbors.filter(peer => peer.topics.includes(topic)) : neighbors;
  const peerNames = [...new Set(peers.slice(0, 3).map(item => model.byId.get(item.id)?.contact.name).filter((name): name is string => Boolean(name)))];
  const affinity = typeof contact.affinity === 'number' && Number.isFinite(contact.affinity)
    ? Math.min(100, Math.max(0, Math.round(contact.affinity)))
    : null;

  return (
    <aside className="wj-galaxy-details" aria-label={`${contact.name}的档案摘要`}>
      <div className="wj-galaxy-panel-kicker"><span>OBSERVATORY</span><small>星体观测台</small><button type="button" className="wj-galaxy-dismiss" onClick={onDismiss} aria-label="关闭好友档案"><X size={17} /></button></div>
      <div className="wj-galaxy-identity">
        <Avatar contact={contact} key={contact.avatar ?? contact.id} />
        <div className="wj-galaxy-identity-name">
          <h2>{contact.name}</h2>
          <div className="wj-galaxy-affinity">
            <span>关系亮度</span> {affinity === null ? <span className="wj-galaxy-stat-missing">暂无</span> : `${affinity} / 100`}
            <small>好感度</small>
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

      {sharedTopics.length > 0 && <section className="wj-galaxy-constellation" aria-label="共同星座">
        <div className="wj-galaxy-constellation-head">
          <span>共同星座</span>
          <small>{topic ? `你也和${peerNames.join('、')}${peers.length > 3 ? '等 ' + peers.length + ' 人' : ''}聊过` : '点选话题，看看你还和谁聊过'}</small>
        </div>
        <div className="wj-galaxy-constellation-topics">
          {sharedTopics.map(label => (
            <button type="button" key={label} aria-pressed={topic === label}
              onClick={() => onTopic(label === topic ? null : label)}>{label}</button>
          ))}
        </div>
      </section>}

      <CharacterStudio compact title="星体观测记录" contact={contact} messages={messages} demo={demo} base={base} current={art?.value}/>

      <button className="wj-galaxy-book" type="button" onClick={onOpenJournal}>
        <span className="wj-galaxy-cover"><BookCover title={book.title} style={book.style} artwork={book.artwork} /></span>
        <span className="wj-galaxy-memory">
          <small>记忆轨道 · 回忆册{book.chapters > 0 && ' · ' + book.chapters + ' 章'}</small>
          <strong>{book.title}</strong>
          {!!star?.memories.length && <em>{star.memories.map(memory => memory.label).join(' · ')}</em>}
        </span>
        <ChevronRight className="wj-galaxy-book-arrow" size={19} aria-hidden="true" />
      </button>

      <button className="wj-galaxy-open" type="button" onClick={onOpenContact}>进入完整观测 <ArrowRight size={18} aria-hidden="true" /></button>
    </aside>
  );
}

export default function Galaxy({ archive, demo, selectedId, onSelect, onOpenContact, onOpenJournal, genderSummary, onChapter }: Props) {
  const books = useMemo(() => getBooks(archive, demo), [archive, demo]);
  const contacts = useMemo(() => books.map(book => book.contact), [books]);
  const chapterCounts = useMemo(() => new Map(books.map(book => [book.contact.id, book.chapters])), [books]);
  const [observing, setObserving] = useState(false);
  const [topic, setTopic] = useState<string | null>(null);
  const [immersive, setImmersive] = useState(false);
  const active = observing ? books.find(book => book.contact.id === selectedId) : undefined;
  useEffect(() => {
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('dialog[open]')) return;
      if (observing) setObserving(false);
      else if (immersive) setImmersive(false);
    }
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, [observing, immersive]);
  const messages = useMemo(() => active ? archive.messages.filter(message => message.contactId === active.contact.id) : [], [archive.messages, active]);
  const model = useMemo(() => buildGalaxyModel(contacts, archive.messages), [contacts, archive.messages]);
  const chapters = useMemo(() => active ? journalChapters(active) : [], [active]);

  return (
    <div className={`wj-galaxy${active ? ' is-observing' : ''}${immersive ? ' is-immersive' : ''}`}>
      <GalaxyMap model={model} activeId={active?.contact.id} topic={active ? topic : null}
        chapters={chapters} chapterCounts={chapterCounts} onChapter={onChapter}
        onSelect={id => { setTopic(null); onSelect(id); setObserving(true); }} onDismiss={() => setObserving(false)}
        immersive={immersive} onImmersive={() => setImmersive(value => !value)} />
      {active && (
        <ContactPanel key={JSON.stringify([demo,active.contact.id])} book={active} messages={messages} demo={demo} base={genderSummary?.(active.contact.id)??''} model={model}
          topic={topic} onTopic={setTopic} onDismiss={() => setObserving(false)} onOpenContact={() => onOpenContact(active.contact.id)} onOpenJournal={() => onOpenJournal(active.contact.id)} />
      )}
    </div>
  );
}
