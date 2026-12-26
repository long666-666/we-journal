import { useMemo, useState } from 'react';
import { ChevronRight, Heart, Link2 } from 'lucide-react';
import { formatDay } from '../../domain/archive';
import { analysisMessages, contactAnalysisRangeKey, indexContactEvents, readContactAnalyses, type ContactEvent, type DateRange } from '../../domain/contactEvents';
import { contactMetrics } from '../../domain/contactMetrics';
import { estimateSelection } from '../../domain/journalEstimate';
import { formatWorkEstimate } from '../../domain/workEstimate';
import type { Contact, Message } from '../../domain/types';
import { ContactTopics, useTopicModule } from './ContactTopics';

type Metrics = ReturnType<typeof contactMetrics>;

const count = new Intl.NumberFormat('zh-CN');
const dayMs = 86_400_000;
const categories: Record<ContactEvent['category'], string> = {
  plan: '共同计划', deep_talk: '深聊', favor: '搭了把手', ordinary: '日常小事',
};
const eventStates: Record<ContactEvent['status'], string> = {
  discussed: '聊过', postponed: '暂时搁置', happened: '已经发生', unclear: '进展未明',
};

function dayLabel(at: number) {
  return new Date(at).toISOString().slice(0, 10);
}

function replyTime(minutes: number | null) {
  if (minutes === null) return '暂无';
  if (minutes < 1) return '不足 1 分钟';
  if (minutes >= 60) return `${Math.round(minutes / 6) / 10} 小时`;
  return `${minutes} 分钟`;
}

function Split({ self, other, contactName, unit }: {
  self: number;
  other: number;
  contactName: string;
  unit: string;
}) {
  const total = self + other;
  if (!total) return <p className="profile-stat-description">暂无可计算的记录</p>;
  const share = Math.round(self / total * 100);
  return <>
    <div className="profile-split-labels">
      <span>我 <strong>{count.format(self)} {unit}</strong></span>
      <span title={contactName}>{contactName} <strong>{count.format(other)} {unit}</strong></span>
    </div>
    <div role="img" className="profile-split-meter" aria-label={`我占 ${share}%，${contactName}占 ${100 - share}%`}>
      <span style={{ inlineSize: `${share}%` }} />
    </div>
  </>;
}

export function ChatRhythm({ metrics, contactName, messages, onOpenChat }: {
  metrics: Metrics;
  contactName: string;
  messages: Message[];
  onOpenChat: (id: string) => void;
}) {
  const gap = metrics.longestGap;
  const streakSource = metrics.streakSourceId;
  const { topic, chooser } = useTopicModule();
  return <section className="panel profile-analysis-panel" aria-labelledby="profile-rhythm-title">
    <header className="section-heading">
      <h2 id="profile-rhythm-title">聊天节奏</h2>
      {metrics.firstAt && <span>{formatDay(metrics.firstAt)} 至 {formatDay(metrics.lastAt)}</span>}
    </header>
    {chooser}
    {topic ? <ContactTopics key={topic.id} topic={topic} messages={messages} onOpenChat={onOpenChat} /> : <div className="profile-rhythm-grid">
      <article className="profile-stat">
        <h3>消息往来</h3>
        <Split self={metrics.selfMessages} other={metrics.otherMessages} contactName={contactName} unit="条" />
      </article>
      <article className="profile-stat">
        <h3>谁先开聊</h3>
        <Split self={metrics.selfStarts} other={metrics.otherStarts} contactName={contactName} unit="次" />
        <p className="profile-stat-description">相隔超过 4 小时的首条消息</p>
      </article>
      <article className="profile-stat">
        <h3>回复间隔</h3>
        <div className="profile-split-labels">
          <span>我 <strong>{replyTime(metrics.selfMedianReplyMinutes)}</strong></span>
          <span title={contactName}>{contactName} <strong>{replyTime(metrics.otherMedianReplyMinutes)}</strong></span>
        </div>
        <p className="profile-stat-description">24 小时内相邻两人发言的间隔中位数</p>
      </article>
      <article className="profile-stat">
        <h3>深夜消息</h3>
        <strong className="profile-stat-number">{metrics.nightPercent === null ? '暂无' : `${metrics.nightPercent}%`}</strong>
        <p className="profile-stat-description">23:00 至次日 04:59</p>
      </article>
      <article className="profile-stat">
        <h3>最长连续聊天</h3>
        <strong className="profile-stat-number">{metrics.peak ? `${metrics.peak} 天` : '暂无'}</strong>
        {metrics.peak > 0 && <p className="profile-stat-description">{dayLabel(metrics.start)} 至 {dayLabel(metrics.end)}</p>}
        {streakSource && <button type="button" className="profile-text-action" onClick={() => onOpenChat(streakSource)}>
          <Link2 size={14} aria-hidden="true" />看连聊第一天
        </button>}
      </article>
      <article className="profile-stat">
        <h3>聊天记录最长间隔</h3>
        <strong className="profile-stat-number">{gap ? `${gap.days} 天` : '暂无'}</strong>
        {gap && <p className="profile-stat-description">{gap.before} 至 {gap.after}</p>}
        {gap && <div className="profile-gap-actions">
          <button type="button" className="profile-text-action" onClick={() => onOpenChat(gap.beforeSourceId)}>看上次聊天</button>
          <button type="button" className="profile-text-action" onClick={() => onOpenChat(gap.sourceId)}>看再次开聊</button>
        </div>}
      </article>
    </div>}
  </section>;
}

export function Affinity({ score, onSave, contactId }: {
  contactId: string;
  score?: number;
  onSave?: (score: number | null) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const value = Number(draft);
  const valid = Boolean(draft.trim()) && Number.isInteger(value) && value >= 0 && value <= 100;
  return <div className="profile-affinity">
    <div className="profile-affinity-label"><Heart size={16} aria-hidden="true" />手记好感度
      <strong>{score === undefined ? '未记录' : `${score} / 100`}</strong>
    </div>
    {onSave && (editing ? <form className="profile-affinity-form" onSubmit={event => {
      event.preventDefault();
      if (valid) {
        onSave(value);
        setEditing(false);
      }
    }}>
      <label>好感度（0–100）<input type="number" min="0" max="100" step="1" required value={draft} onChange={event => setDraft(event.target.value)} /></label>
      <button className="button accent-button" type="submit" disabled={!valid}>保存</button>
      <button className="button" type="button" onClick={() => setEditing(false)}>取消</button>
      {score !== undefined && <button className="button" type="button" onClick={() => { onSave(null); setEditing(false); }}>清除</button>}
    </form> : <button type="button" className="profile-text-action" onClick={() => {
      setDraft(score === undefined ? '' : String(score));
      setEditing(true);
    }}>{score === undefined ? '记录我的感受' : '编辑我的感受'}</button>)}
    <a className="button" href={'#assistant/' + encodeURIComponent(contactId) + '/affinity'}>双向好感度</a>
    <a className="button" href={'#assistant/' + encodeURIComponent(contactId)}>问聊天助手</a>
  </div>;
}

function availableRange(messages: Message[]): DateRange {
  return messages.reduce<DateRange>((range, message) => {
    const day = formatDay(message.at);
    return { start: !range.start || day < range.start ? day : range.start, end: day > range.end ? day : range.end };
  }, { start: '', end: '' });
}

function recentRange(available: DateRange, days: number): DateRange {
  if (!available.end || !days) return available;
  const start = dayLabel(Date.parse(available.end) - (days - 1) * dayMs);
  return { start: start < available.start ? available.start : start, end: available.end };
}

export function ContactEvents({
  contact,
  messages,
  events,
  analysisRange,
  analysisBusy,
  analysisNotice,
  onAnalyze,
  onOpenChat,
  journalEventIds,
  onOpenEventJournal,
}: {
  contact: Contact;
  messages: Message[];
  events?: ContactEvent[];
  analysisRange?: DateRange;
  analysisBusy?: boolean;
  analysisNotice?: string;
  onAnalyze?: (start: string, end: string) => void;
  onOpenChat: (id: string) => void;
  journalEventIds?: string[];
  onOpenEventJournal?: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [selectedRange, setSelectedRange] = useState<DateRange | null>(null);
  const [selectedPreset, setSelectedPreset] = useState<number | null>(() => analysisRange ? null : 90);
  const filterKey = 'wejourney.contact-events-view.' + contact.id;
  const [historyRange, setHistoryRange] = useState(() => {
    try { return sessionStorage.getItem(filterKey) ?? ''; } catch { return ''; }
  });
  const range = useMemo(() => availableRange(messages), [messages]);
  const byId = useMemo(() => new Map(messages.map(message => [message.id, message])), [messages]);
  const saved = onAnalyze ? readContactAnalyses(contact.id) : [];
  const entries = events && analysisRange ? [{ range: analysisRange, events }, ...saved] : saved;
  const activeRange = entries.find(entry => contactAnalysisRangeKey(entry.range) === historyRange)?.range;
  const chosen = selectedRange ?? activeRange ?? analysisRange ?? recentRange(range, 90);
  function showHistory(key: string) {
    setHistoryRange(key);
    try { sessionStorage.setItem(filterKey, key); } catch { /* The filter still works in this view. */ }
  }
  const valid = Boolean(chosen.start && chosen.end) && chosen.start <= chosen.end && chosen.start >= range.start && chosen.end <= range.end;
  const selectedRows = useMemo(() => valid
    ? analysisMessages(messages, { start: chosen.start, end: chosen.end }) : [],
  [valid, chosen.start, chosen.end, messages]);
  const selectedCount = selectedRows.length;
  const estimate = useMemo(() => open && selectedCount ? estimateSelection(selectedRows,true) : undefined, [open,selectedRows,selectedCount]);
  const presets = [{ label: '最近 30 天', days: 30 }, { label: '最近 90 天', days: 90 }, { label: '全部日期', days: 0 }];
  const byRange = new Map<string, { range: DateRange; batches: ContactEvent[][] }>();
  for (const entry of entries) {
    const key = contactAnalysisRangeKey(entry.range);
    const existing = byRange.get(key);
    if (existing) existing.batches.push(entry.events);
    else byRange.set(key, { range: entry.range, batches: [entry.events] });
  }
  const filter = byRange.has(historyRange) ? historyRange : '';
  const allIndexed = indexContactEvents(entries.length ? entries.map(entry => entry.events) : events ? [events] : []);
  const indexed = filter ? indexContactEvents(byRange.get(filter)?.batches ?? []) : allIndexed;
  const links = new Map<string, string>();
  const included = new Set(journalEventIds);
  for (const { aliases } of allIndexed) {
    const link = aliases.find(id => included.has(id));
    if (link) for (const alias of aliases) links.set(alias, link);
  }
  if (!onAnalyze && !events && !entries.length && !analysisNotice) return null;
  return <section className="panel profile-analysis-panel profile-events" aria-labelledby="profile-events-title" aria-busy={analysisBusy || undefined}>
    <header className="section-heading">
      <div>
        <h2 id="profile-events-title">我们之间的事</h2>
        {analysisRange && byRange.size < 2 && <p className="profile-stat-description">{analysisRange.start} 至 {analysisRange.end}</p>}
      </div>
      {onAnalyze && <button type="button" className="button" disabled={!messages.length || analysisBusy} aria-expanded={open}
        aria-controls="profile-analysis-range" onClick={() => setOpen(value => !value)}>{analysisBusy ? '正在整理…' : open ? '收起日期' : events ? '重新分析' : '分析这段聊天'}</button>}
    </header>
    {open && onAnalyze && <form id="profile-analysis-range" className="profile-analysis-form" onSubmit={event => {
      event.preventDefault();
      if (!analysisBusy && selectedCount) {
        if (filter) showHistory(contactAnalysisRangeKey(chosen));
        onAnalyze(chosen.start, chosen.end);
      }
    }}>
      <p>确认后会将所选日期内的聊天发送给已配置的模型。<a href="#settings">模型设置</a></p>
      {estimate && <p aria-live="polite">{formatWorkEstimate(estimate)}</p>}
      <div className="profile-analysis-presets" role="group" aria-label="快捷日期范围">
        {presets.map(preset => {
          const next = recentRange(range, preset.days);
          return <button key={preset.days} className="button" type="button" disabled={analysisBusy}
            aria-pressed={selectedPreset === preset.days}
            onClick={() => { setSelectedRange(next); setSelectedPreset(preset.days); }}>{preset.label}</button>;
        })}
      </div>
      <div className="profile-analysis-dates">
        <label>开始日期<input type="date" min={range.start} max={range.end} required value={chosen.start} disabled={analysisBusy}
          onChange={event => { setSelectedRange({ ...chosen, start: event.target.value }); setSelectedPreset(null); }} /></label>
        <label>结束日期<input type="date" min={range.start} max={range.end} required value={chosen.end} disabled={analysisBusy}
          onChange={event => { setSelectedRange({ ...chosen, end: event.target.value }); setSelectedPreset(null); }} /></label>
      </div>
      <div className="profile-analysis-actions">
        <output aria-live="polite">{valid ? selectedCount ? `日期范围内有 ${count.format(selectedCount)} 条消息` : '所选日期内没有可分析的消息。' : '起止日期须在档案范围内，开始日期须早于或等于结束日期。'}</output>
        <button className="button accent-button" type="submit" disabled={Boolean(analysisBusy || !selectedCount)}>{analysisBusy ? '正在整理…' : '开始分析'}</button>
      </div>
    </form>}
    {analysisNotice && <p className="profile-analysis-notice" role="status">{analysisNotice}
      {analysisNotice.includes('生成上限') && <> <a className="profile-text-action" href="#settings/generation-limits" target="_blank" rel="noopener">调整生成上限</a></>}
    </p>}
    {byRange.size > 1 && <label className="profile-event-history">
      <span>已整理的日期</span>
      <select value={filter} onChange={event => {
        showHistory(event.target.value);
        setSelectedRange(null);
        setSelectedPreset(null);
      }}>
        <option value="">全部已整理日期</option>
        {[...byRange].map(([key, { range }]) =>
          <option key={key} value={key}>{range.start} 至 {range.end}</option>)}
      </select>
    </label>}
    {indexed.length > 0 && <div className="profile-event-grid">{indexed.map(({ event }) => {
      const sources = event.sourceIds.flatMap(id => byId.get(id) ?? []);
      const journalId = links.get(event.id);
      return <article className="profile-event" key={event.id}>
        <div className="profile-event-labels"><span>{categories[event.category]}</span><span>{eventStates[event.status]}</span></div>
        <h3>{event.title}</h3>
        <p>{event.summary}</p>
        {sources.length > 0 && <details className="profile-event-evidence">
          <summary><Link2 size={15} aria-hidden="true" />查看 {sources.length} 条相关原话</summary>
          <ul>{sources.map(message => <li key={message.id}><button type="button" onClick={() => onOpenChat(message.id)}>
            <div><small>{formatDay(message.at)} {message.at.slice(11, 16)} · {message.sender === 'self' ? '我' : message.senderName ?? contact.name}</small>
              <span>{message.text}</span></div><ChevronRight size={17} aria-hidden="true" />
          </button></li>)}</ul>
        </details>}
        {onOpenEventJournal && journalId && <button type="button" className="profile-text-action"
          onClick={() => onOpenEventJournal(journalId)}>查看回忆册章节<ChevronRight size={15} aria-hidden="true" /></button>}
      </article>;
    })}</div>}
    {!indexed.length && !analysisBusy && !analysisNotice && <p className="profile-events-empty">
      {events || entries.length ? '这段对话暂未找到可引用的事件，可以试试其他日期。' : '整理一起做过的事、反复提起的约定和那些日常小事。'}
    </p>}
  </section>;
}
