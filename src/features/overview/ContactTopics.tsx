import { useMemo, useRef, useState } from 'react';
import { ChevronRight, Sparkles } from 'lucide-react';
import { normalizeTopicKeywords, topicMetrics, topics, type TopicId } from '../../domain/topicMetrics';
import type { Message } from '../../domain/types';
import './contact-topics.css';

const moduleKey = 'wejourney.chat-rhythm-module.v1';
const keywordsKey = (id: TopicId) => 'wejourney.chat-rhythm-keywords.v1.' + id;
type ModuleId = TopicId | 'general';

function readModule(): ModuleId {
  try {
    const value = sessionStorage.getItem(moduleKey);
    return topics.find(topic => topic.id === value)?.id ?? 'general';
  } catch {
    return 'general';
  }
}

function readKeywords(id: TopicId) {
  try {
    return normalizeTopicKeywords(JSON.parse(localStorage.getItem(keywordsKey(id)) ?? 'null'));
  } catch {
    return [];
  }
}

export function useTopicModule() {
  const [id, setId] = useState(readModule);
  return {
    topic: topics.find(topic => topic.id === id),
    chooser: <div className="profile-module-chooser" role="group" aria-label="聊天节奏模块">
      {[{ id: 'general', name: '通用' } as const, ...topics].map(module =>
        <button key={module.id} className="button" aria-pressed={id === module.id} type="button" onClick={() => {
          setId(module.id);
          try { sessionStorage.setItem(moduleKey, module.id); } catch { /* Keep the choice in this view. */ }
        }}>{module.name}</button>)}
    </div>,
  };
}

export function ContactTopics({ topic, messages, onOpenChat }: {
  topic: typeof topics[number];
  messages: Message[];
  onOpenChat: (id: string) => void;
}) {
  const [extra, setExtra] = useState(() => readKeywords(topic.id));
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ message: string; error?: boolean }>();
  const requested = useRef(false);
  const keywords = useMemo(() => normalizeTopicKeywords([...topic.keywords, ...extra]), [topic, extra]);
  const report = useMemo(() => topicMetrics(messages, keywords), [messages, keywords]);

  async function generate() {
    if (requested.current) return;
    requested.current = true;
    setBusy(true);
    setFeedback(undefined);
    try {
      const response = await fetch('/api/topic-keywords', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ theme: topic.name }),
        signal: AbortSignal.timeout(32_000),
      });
      const payload = await response.json().catch(() => null);
      if (response.status === 404 || response.status === 405 || (response.ok && !payload)) {
        throw new Error('当前预览没有加载关键词接口。请重新启动 wejourney 后刷新。');
      }
      if (!response.ok) throw new Error(typeof payload?.error === 'string' ? payload.error : '关键词生成失败，请检查模型设置。');
      const builtIn = new Set(normalizeTopicKeywords(topic.keywords).map(word => word.toLowerCase()));
      const generated = normalizeTopicKeywords(payload.keywords).filter(word => !builtIn.has(word.toLowerCase()))
        .slice(0, 32 - builtIn.size);
      if (!generated.length) {
        setFeedback({ message: '这次没有生成新的可用词，已保留当前词表。' });
        return;
      }
      setExtra(generated);
      try {
        localStorage.setItem(keywordsKey(topic.id), JSON.stringify(generated));
        setFeedback({ message: `已补充 ${generated.length} 个关键词，并重新统计。` });
      } catch {
        setFeedback({ message: '已重新统计，生成的词表暂时保留在当前页面中。' });
      }
    } catch (error) {
      const message = error instanceof Error && !(error instanceof TypeError) ? error.message : '无法连接本地应用，请稍后重试。';
      setFeedback({ message, error: true });
    } finally {
      requested.current = false;
      setBusy(false);
    }
  }

  function restore() {
    setExtra([]);
    try {
      localStorage.removeItem(keywordsKey(topic.id));
      setFeedback({ message: '已恢复默认词表。' });
    } catch {
      setFeedback({ message: '已在当前页面恢复默认词表。' });
    }
  }

  return <div className="profile-topic">
    <div className="profile-topic-metrics">
      <div><strong>{report.matchedMessages.toLocaleString('zh-CN')}</strong><span>命中消息</span></div>
      <div><strong>{report.matchedDays.toLocaleString('zh-CN')}</strong><span>聊到的天数</span></div>
      <div><strong>{report.nightMessages.toLocaleString('zh-CN')}</strong><span>深夜命中</span></div>
      <div><strong>{report.nightPercent === null ? '—' : report.nightPercent + '%'}</strong><span>主题消息深夜占比</span></div>
    </div>
    <p className="profile-stat-description">按关键词匹配，单条消息只计一次。深夜为 23:00 至次日 04:59。</p>
    {!!report.topKeywords.length && <div className="profile-topic-terms" aria-label="关键词命中次数">
      {report.topKeywords.map(({ keyword, count }) => <span key={keyword}>{keyword}<b>{count}</b></span>)}
    </div>}
    <details className="profile-topic-dictionary">
      <summary>查看和扩充词表（{keywords.length} 个）</summary>
      <div className="profile-topic-terms">{keywords.map(word => <span key={word}>{word}</span>)}</div>
      <p className="profile-stat-description">AI 只接收主题名，聊天内容在当前浏览器内统计。</p>
      <div className="profile-topic-actions">
        <button type="button" className="button" disabled={busy} onClick={() => void generate()}><Sparkles size={15} aria-hidden="true" />{busy ? '正在生成…' : 'AI 扩充关键词'}</button>
        {!!extra.length && <button type="button" className="button" disabled={busy} onClick={restore}>恢复默认词表</button>}
      </div>
    </details>
    {feedback && <p className="profile-topic-feedback" role={feedback.error ? 'alert' : 'status'}>{feedback.message}</p>}
    {report.examples.length ? <div className="profile-topic-examples">
      <h3>最近聊到的原话</h3>
      {report.examples.map(({ message, keywords }) => <button type="button" key={message.id} onClick={() => onOpenChat(message.id)}>
        <span><small>{message.at.slice(0, 10)} · {keywords.join('、')}</small><span>{message.text}</span></span><ChevronRight size={16} aria-hidden="true" />
      </button>)}
    </div> : <p className="profile-stat-description">这份档案里暂未匹配到该主题的关键词。</p>}
  </div>;
}
