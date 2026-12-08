import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, BookOpen, CalendarDays, ChevronRight, MessageCircle, Search } from 'lucide-react';
import { formatDay } from '../../domain/archive';
import type { ContactEvent } from '../../domain/contactEvents';
import { contactMetrics } from '../../domain/contactMetrics';
import type { Archive, Contact, Message } from '../../domain/types';
import { Affinity, ChatRhythm, ContactEvents } from './ContactAnalysis';
import './overview.css';

const num = new Intl.NumberFormat('en-US');
const dayMs = 86400000;
const dayOf = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
const timeOf = (at: string) => at.slice(11, 16);
const newestFirst = (a: Message, b: Message) => b.at.localeCompare(a.at);

function recentDate(at?: string) {
  return at ? new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric' }).format(new Date(at)) : '—';
}

function monthly(messages: Message[], months: number, offset = 0) {
  const latest = messages.length ? new Date(messages.reduce((max, message) => message.at > max ? message.at : max, messages[0].at)) : new Date();
  const start = new Date(latest.getFullYear(), latest.getMonth() - months + 1 - offset, 1);
  const counts = new Map<string, number>();
  for (const message of messages) {
    const key = message.at.slice(0, 7);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return Array.from({ length: months }, (_, index) => {
    const date = new Date(start.getFullYear(), start.getMonth() + index, 1);
    const key = dayOf(date).slice(0, 7);
    return { key, label: `${date.getMonth() + 1}月`, value: counts.get(key) ?? 0 };
  });
}

function groupByContact(messages: Message[]) {
  const index = new Map<string, { count: number; last: string }>();
  for (const { contactId, at } of messages) {
    const existing = index.get(contactId);
    if (existing) {
      existing.count++;
      if (existing.last < at) existing.last = at;
    } else index.set(contactId, { count: 1, last: at });
  }
  return index;
}

export function Avatar({ contact, size = 42 }: { contact: Contact; size?: number }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [contact.avatar]);
  const hue = Array.from(contact.name).reduce((sum, char) => sum + char.charCodeAt(0), 0) % 360;
  return <span className="avatar" aria-hidden="true" style={{ width: size, height: size, backgroundColor: `hsl(${hue} 17% 40%)` }}>
    {contact.avatar && !failed ? <img src={contact.avatar} alt="" onError={() => setFailed(true)} /> : contact.name.slice(0, 1)}
  </span>;
}

function Chart({ data }: { data: { label: string; value: number; key: string }[] }) {
  const largest = Math.max(0, ...data.map(item => item.value));
  const step = largest < 25 ? 10 : largest < 150 ? 50 : largest < 750 ? 250 : 1000;
  const max = Math.max(step, Math.ceil(largest / step / 3) * step * 3);
  const ticks = [max, Math.round(max * 2 / 3), Math.round(max / 3), 0];
  return <div className="trend-chart" role="img" aria-label={`月度聊天趋势。${data.map(d => `${d.key} ${d.value} 条`).join('，')}`}>
    <div className="chart-ticks" aria-hidden="true">{ticks.map((value, i) => <span key={i}>{num.format(value)}</span>)}</div>
    <div className="chart-data" aria-hidden="true">
      <div className="chart-lines"><i /><i /><i /><i /></div>
      <div className="chart-bars">{data.map((entry, index) => <div className="bar-col" key={entry.key} title={`${entry.key} · ${entry.value} 条`}>
        <div className={index === data.length - 1 ? 'bar bar-last' : 'bar'} style={{ height: `${entry.value / max * 100}%` }} />
      </div>)}</div>
      <div className="chart-months">{data.map(entry => <span key={entry.key}>{entry.label}</span>)}</div>
    </div>
  </div>;
}

function Cover({ title }: { title: string }) {
  return <span className="cover-image"><span>{title}</span></span>;
}

export function Dashboard({ archive, demo, onOpenContact, onOpenJournal }: { archive: Archive; demo: boolean; onOpenContact: (id: string) => void; onOpenJournal: (id: string) => void }) {
  const [months, setMonths] = useState(12);
  const [kind, setKind] = useState<Contact['kind']>('private');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState('count');
  const counts = useMemo(() => groupByContact(archive.messages), [archive.messages]);
  const chart = useMemo(() => monthly(archive.messages, months), [archive.messages, months]);
  const book = demo ? archive.contacts.find(item => item.id === 'ayuan') : archive.contacts
    .filter(item => item.kind === 'private')
    .sort((a, b) => (counts.get(b.id)?.last ?? '').localeCompare(counts.get(a.id)?.last ?? ''))[0];
  const days = new Set(archive.messages.map(message => formatDay(message.at))).size;
  const contacts = archive.contacts.filter(item => item.kind === kind && item.name.toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a, b) => sort === 'recent' ? (counts.get(b.id)?.last ?? '').localeCompare(counts.get(a.id)?.last ?? '') : (counts.get(b.id)?.count ?? 0) - (counts.get(a.id)?.count ?? 0));
  return <div className="workspace dashboard">
    <section className="overview-heading">
      <div><h1>和朋友聊过的这些年</h1><div className="overview-totals">
        <span><strong>{num.format(archive.contacts.length)}</strong> 位联系人</span>
        <span><strong>{num.format(archive.messages.length)}</strong> 条消息</span>
        <span><strong>{num.format(days)}</strong> 天有交流</span>
      </div></div>
      <select aria-label="聊天趋势时间范围" value={months} onChange={event => setMonths(Number(event.target.value))}>
        <option value={12}>近 12 个月</option><option value={6}>近 6 个月</option><option value={3}>近 3 个月</option>
      </select>
    </section>
    <section className="overview-split">
      <article className="panel trend-panel">
        <div className="section-heading"><h2>聊天趋势</h2><span>按月统计</span></div>
        <Chart data={chart} />
      </article>
      <article className="panel recent-book">
        <h2>{demo ? '最近的回忆册' : '回忆册'}</h2>
        {book ? <div className="book-summary">
          <Cover title={`我和${book.name}的回忆册`} />
          <div><h3>我和{book.name}的回忆册</h3><p>{demo ? '那份去年的攻略' : '打开本地书稿'}</p>
            <button type="button" className="button accent-button" onClick={() => onOpenJournal(book.id)}>{demo ? '继续翻阅' : '翻开回忆册'}</button></div>
        </div> : <p className="empty-state">导入一段聊天后，可以创建回忆册。</p>}
      </article>
    </section>
    <section className="panel contacts-panel">
      <div className="contacts-controls">
        <div className="section-heading"><h2>联系人</h2><div className="segment" aria-label="会话类型">
          <button type="button" aria-pressed={kind === 'private'} onClick={() => setKind('private')}>私聊</button>
          <button type="button" aria-pressed={kind === 'group'} onClick={() => setKind('group')}>群聊</button>
        </div></div>
        <div className="list-filters">
          <label className="search-input"><Search size={18} aria-hidden="true" /><input placeholder="搜索联系人" aria-label="搜索联系人" value={query} onChange={event => setQuery(event.target.value)} /></label>
          <select aria-label="联系人排序" value={sort} onChange={event => setSort(event.target.value)}><option value="count">按消息数排序</option><option value="recent">按最近聊天排序</option></select>
        </div>
      </div>
      {contacts.length ? <div className="contact-table">
        <div className="contact-grid contact-header"><span>联系人</span><span>聊天记录</span><span>最近一次聊天</span><span /></div>
        {contacts.map(item => <button type="button" className="contact-grid contact-row" key={item.id} onClick={() => onOpenContact(item.id)}>
          <span className="contact-name"><Avatar contact={item} size={40} /><span>{item.name}</span></span>
          <span>{num.format(counts.get(item.id)?.count ?? 0)} 条</span><span>{recentDate(counts.get(item.id)?.last)}</span><ChevronRight size={19} aria-hidden="true" />
        </button>)}
      </div> : <p className="empty-state">没有符合条件的联系人。</p>}
    </section>
  </div>;
}

export function Library({ archive, onOpenJournal }: { archive: Archive; onOpenJournal: (id: string) => void }) {
  const contacts = archive.contacts.filter(contact => contact.kind === 'private');
  return <section className="workspace"><h1>回忆册</h1>
    {contacts.length ? <div className="library-grid">{contacts.map(contact => <button key={contact.id} type="button" className="panel library-book" onClick={() => onOpenJournal(contact.id)}>
      <Cover title={`我和${contact.name}的回忆册`} /><span>我和{contact.name}的回忆册</span>
    </button>)}</div> : <p className="empty-state">导入一段私聊，开始整理回忆。</p>}
  </section>;
}

interface ContactProfileProps {
  contact: Contact;
  messages: Message[];
  onOpenChat: (id?: string) => void;
  onOpenJournal?: () => void;
  analysisBusy?: boolean;
  events?: ContactEvent[];
  analysisRange?: { start: string; end: string };
  analysisNotice?: string;
  onAnalyze?: (start: string, end: string) => void;
  affinity?: number;
  onAffinity?: (value: number | null) => void;
  journalEventIds?: string[];
  onOpenEventJournal?: (eventId: string) => void;
}

export function ContactProfile({
  contact, messages, onOpenChat, onOpenJournal, analysisBusy, events, analysisRange, analysisNotice,
  onAnalyze, affinity, onAffinity, journalEventIds, onOpenEventJournal,
}: ContactProfileProps) {
  const metrics = useMemo(() => contactMetrics(messages), [messages]);
  const byDay = useMemo(() => {
    const days = new Map<string, Message[]>();
    for (const message of [...messages].sort(newestFirst)) {
      const day = formatDay(message.at);
      const items = days.get(day);
      if (items) items.push(message);
      else days.set(day, [message]);
    }
    return days;
  }, [messages]);
  const [selected, setSelected] = useState(() => [...byDay.keys()][0] ?? '');
  const visibleDay = byDay.has(selected) ? selected : [...byDay.keys()][0] ?? '';
  const latest = [...byDay.keys()][0] ?? dayOf(new Date());
  const end = new Date(`${latest}T12:00:00`);
  const start = new Date(end);
  start.setDate(start.getDate() - 364);
  start.setDate(start.getDate() - (start.getDay() + 6) % 7);
  const calendar: string[] = [];
  for (const date = new Date(start); date <= end; date.setDate(date.getDate() + 1)) calendar.push(dayOf(date));
  const chosen = byDay.get(visibleDay) ?? [];
  return <section className="workspace profile-page" key={contact.id}>
    <div className="profile-intro"><Avatar contact={contact} size={68} /><div><h1>我和{contact.name}</h1><p>{num.format(messages.length)} 条消息 · {byDay.size} 天有交流</p></div>
      {onOpenJournal && <button className="button accent-button" type="button" onClick={onOpenJournal}><BookOpen size={17} />翻开回忆册</button>}
    </div>
    {contact.kind === 'private' && <>
      <Affinity score={affinity} onSave={onAffinity} />
      <ChatRhythm metrics={metrics} contactName={contact.name} messages={messages} onOpenChat={onOpenChat} />
      <ContactEvents contact={contact} messages={messages} analysisBusy={analysisBusy} events={events} analysisRange={analysisRange}
        analysisNotice={analysisNotice} onAnalyze={onAnalyze} onOpenChat={onOpenChat} journalEventIds={journalEventIds}
        onOpenEventJournal={onOpenEventJournal} />
    </>}
    <div className="panel activity-panel">
      <div className="section-heading"><h2>聊天日历</h2><span>截至 {latest}</span></div>
      <div className="heatmap-scroll"><div className="heatmap" aria-label="聊天日历">
        {calendar.map(day => {
          const count = byDay.get(day)?.length ?? 0;
          const level = count ? Math.min(4, Math.ceil(Math.log2(count + 1))) : 0;
          return <button key={day} type="button" className={`heat-day heat-${level}`} title={`${day} · ${count} 条消息`} aria-label={`${day} ${count} 条消息`} aria-pressed={day === visibleDay} disabled={!count} onClick={() => setSelected(day)} />;
        })}
      </div></div>
      <div className="day-head"><strong>{visibleDay || '暂无聊天'}</strong><span>{chosen.length} 条消息</span><button type="button" className="button" onClick={() => onOpenChat(chosen[0]?.id)}>查看聊天</button></div>
    </div>
    {chosen.length > 0 && <section className="panel profile-quotes"><h2>当天的聊天</h2>
      {chosen.slice(0, 4).reverse().map(message => <button key={message.id} type="button" onClick={() => onOpenChat(message.id)}><small>{timeOf(message.at)} · {message.sender === 'self' ? '我' : message.senderName ?? contact.name}</small><span>{message.text}</span></button>)}
    </section>}
  </section>;
}

export function Chat({ contact, messages, messageId, onBack, backLabel }: { contact: Contact; messages: Message[]; messageId?: string; onBack: () => void; backLabel: string }) {
  const sorted = useMemo(() => [...messages].sort((a, b) => a.at.localeCompare(b.at)), [messages]);
  const anchor = sorted.findIndex(item => item.id === messageId);
  const defaultDate = formatDay(sorted[anchor >= 0 ? anchor : sorted.length - 1]?.at ?? '');
  const [selection, setSelection] = useState<{ forId?: string; day: string }>({ forId: messageId, day: '' });
  const day = selection.forId === messageId && selection.day ? selection.day : defaultDate;
  const anchored = !selection.day || selection.forId !== messageId ? messageId : undefined;
  const [limit, setLimit] = useState(100);
  const matches = sorted.filter(item => formatDay(item.at) === day);
  const position = matches.findIndex(item => item.id === anchored);
  const start = position >= 0 ? Math.max(0, position - Math.floor(limit / 2)) : Math.max(0, matches.length - limit);
  const visible = matches.slice(start, start + limit);
  const dayList = [...new Set(sorted.map(item => formatDay(item.at)))].reverse();
  useEffect(() => {
    const target = document.querySelector<HTMLElement>('.chat-line.is-target');
    target?.scrollIntoView({ block: 'center', behavior: 'instant' });
    target?.focus({ preventScroll: true });
  }, [anchored, day]);
  return <div className="chat-page">
    <header className="app-topbar chat-toolbar">
      <button type="button" className="button" onClick={onBack}><ArrowLeft size={17} />{backLabel}</button>
      <h1>与{contact.name}的聊天</h1>
      <select aria-label="跳转聊天日期" value={day} onChange={event => { setLimit(100); setSelection({ forId: messageId, day: event.target.value }); }}>
        {!day && <option value="">暂无日期</option>}{dayList.map(value => <option key={value} value={value}>{value}</option>)}
      </select>
    </header>
    <div className="chat-scroll">
      <div className="chat-date"><span><CalendarDays size={16} />{day || '暂无聊天'}</span></div>
      {matches.length > visible.length && <button type="button" className="button chat-more" onClick={() => setLimit(value => value + 100)}>加载更多当天聊天</button>}
      <div className="chat-lines">{visible.map(message => <article tabIndex={message.id === anchored ? -1 : undefined} className={`chat-line ${message.sender === 'self' ? 'mine' : ''} ${message.id === anchored ? 'is-target' : ''}`} key={message.id}>
        {message.sender === 'other' ? <Avatar contact={contact} size={40} /> : <Avatar contact={{ ...contact, name: '我', avatar: undefined }} size={40} />}
        <div><span className="chat-author">{message.sender === 'self' ? '我' : message.senderName ?? contact.name}</span><div className="chat-message">
          <span className="bubble">{message.text}{message.id === anchored && <small className="chat-anchor">已定位</small>}</span><time>{timeOf(message.at)}</time>
        </div></div>
      </article>)}</div>
    </div>
  </div>;
}

export function ArchiveSearch({ archive, onOpenChat }: { archive: Archive; onOpenChat: (id: string, messageId: string) => void }) {
  const [query, setQuery] = useState('');
  const term = query.trim().toLowerCase();
  const matches = useMemo(() => term ? archive.messages.filter(message => message.text.toLowerCase().includes(term)).sort(newestFirst) : [], [archive.messages, term]);
  const contacts = new Map(archive.contacts.map(contact => [contact.id, contact]));
  return <section className="workspace"><h1>搜索聊天</h1>
    <label className="search-input search-wide"><Search size={19} /><input placeholder="输入关键词" aria-label="搜索聊天关键词" value={query} onChange={event => setQuery(event.target.value)} /></label>
    {term && <section className="panel search-results"><h2>{matches.length} 条结果</h2>
      {matches.slice(0, 80).map(message => <button type="button" key={message.id} onClick={() => onOpenChat(message.contactId, message.id)}>
        <span><small>{contacts.get(message.contactId)?.name} · {formatDay(message.at)} {timeOf(message.at)}</small><span>{message.text}</span></span><ChevronRight size={18} />
      </button>)}
      {!matches.length && <p className="empty-state">没有找到这段聊天。</p>}
    </section>}
  </section>;
}

export function Annual({ archive, onOpenContact }: { archive: Archive; onOpenContact: (id: string) => void }) {
  const years = [...new Set(archive.messages.map(message => message.at.slice(0, 4)))].sort().reverse();
  const [choice, setChoice] = useState('');
  const year = years.includes(choice) ? choice : years[0] ?? String(new Date().getFullYear());
  const messages = archive.messages.filter(message => message.at.startsWith(year + '-'));
  const counts = groupByContact(messages);
  const data = Array.from({ length: 12 }, (_, index) => {
    const key = `${year}-${String(index + 1).padStart(2, '0')}`;
    return { key, label: `${index + 1}月`, value: messages.filter(message => message.at.startsWith(key)).length };
  });
  const days = new Set(messages.map(message => formatDay(message.at))).size;
  const ranked = archive.contacts.filter(contact => counts.has(contact.id)).sort((a, b) => (counts.get(b.id)?.count ?? 0) - (counts.get(a.id)?.count ?? 0)).slice(0, 5);
  return <section className="workspace annual-page"><div className="overview-heading">
    <div><h1>{year} 年度报告</h1><div className="overview-totals"><span><strong>{counts.size}</strong> 位联系人</span><span><strong>{num.format(messages.length)}</strong> 条消息</span><span><strong>{days}</strong> 天有交流</span></div></div>
    <select aria-label="报告年份" value={year} onChange={event => setChoice(event.target.value)}>{(years.length ? years : [year]).map(value => <option key={value} value={value}>{value}</option>)}</select>
  </div><div className="overview-split">
    <div className="panel trend-panel"><h2>每月聊天数</h2><Chart data={data} /></div>
    <div className="panel annual-people"><h2>今年常聊的人</h2>{ranked.map(contact => <button type="button" key={contact.id} onClick={() => onOpenContact(contact.id)}><Avatar contact={contact} size={32} /><span>{contact.name}</span><small>{num.format(counts.get(contact.id)?.count ?? 0)} 条</small><MessageCircle size={15} /></button>)}</div>
  </div></section>;
}
