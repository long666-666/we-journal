import type { Ref } from 'react';
import { BookOpen, CalendarDays, CircleHelp, Sparkles } from 'lucide-react';
import { monthLabel, type GalaxyModel, type GalaxyStar } from '../../domain/galaxyModel';
import type { GalaxyChapter } from './Galaxy';
import type { Playback } from './useGalaxyPlayback';
import { epochOf, signature } from './stellarLight';

interface SceneProps {
  model: GalaxyModel;
  playback: Playback;
}

export function EvolutionCaption({ model, playback }: SceneProps) {
  const { timeline, scene } = playback;
  if (scene === 'atlas') return null;
  const event = timeline !== null ? model.events[timeline] : null;
  const title = timeline !== null ? monthLabel(model.months[timeline]) : scene === 'opening' ? '最初，只有你' : '时光汇成了星河';
  const quiet = timeline !== null && event?.active === 0;
  const note = event?.note ?? (scene === 'opening' ? '从这份档案里的第一条消息开始。'
    : `在这 ${model.months.length} 个月里，${model.stars.filter(star => star.count).length} 位好友在这里留下了消息。`);
  return <div className="wj-evolution-caption" key={quiet ? 'silence' : title} aria-live="polite">
    <div><span>{title}</span>
      {event && <small>{event.active} 位活跃好友{event.arrivals > 0 && '　+' + event.arrivals + ' 颗新星'}{event.reunions > 0 && '　' + event.reunions + ' 颗复燃'}</small>}
    </div>
    <p>{note}</p>
  </div>;
}

interface OrbitProps extends SceneProps {
  star: GalaxyStar;
  anchor: Ref<HTMLDivElement>;
  chapters: GalaxyChapter[];
  onChapter: (id: string) => void;
  onMonth: (index: number) => void;
}

export function MemoryOrbit({ model, star, playback, chapters, anchor, onChapter, onMonth }: OrbitProps) {
  const { timeline } = playback;
  const available = chapters.filter(chapter => timeline === null || (chapter.month && chapter.month <= model.months[timeline]));
  const links = available.length
    ? available.map(chapter => ({
        id: chapter.id, label: chapter.title || '回忆册章节', tip: '阅读回忆 · ' + chapter.title,
        meta: chapter.month?.replace('-', '.') ?? '回忆册', go: () => onChapter(chapter.id),
      }))
    : star.history.map((item, index) => ({ index, count: item.count }))
      .filter(m => m.count && (timeline === null || m.index <= timeline))
      .sort((a, b) => b.count - a.count || b.index - a.index).slice(0, 4)
      .sort((a, b) => a.index - b.index).map(m => ({
        id: String(m.index), label: monthLabel(model.months[m.index]), tip: '回看 ' + monthLabel(model.months[m.index]),
        meta: m.count.toLocaleString('zh-CN') + ' 条消息', go: () => onMonth(m.index),
      }));
  // Distribute four chapter shortcuts over the entire book, including its end.
  const satellites = links.length <= 4 ? links : Array.from({ length: 4 }, (_, i) => links[Math.round((links.length - 1) * i / 3)]);
  const traits = signature(star, epochOf(star, timeline), available.length);
  return <div className="wj-memory-orbit" ref={anchor}>
    <div className="wj-orbit-assembly">
      <div className="wj-orbit-reticle" aria-hidden="true"><i /><i /></div>
      {satellites.map((link, i) => <button key={link.id} type="button"
        className="wj-memory-satellite" data-slot={[0, 3, 1, 2][i]} data-chapter={!!available.length} aria-label={link.tip}
        title={link.tip} onClick={link.go}>
        <span>{available.length ? <BookOpen size={13} /> : <CalendarDays size={13} />}</span>
        <span><strong>{link.label}</strong><small>{link.meta}</small></span>
      </button>)}
      <div className="wj-orbit-name"><b>{star.contact.name}</b>
        <small><Sparkles size={12} />{traits.slice(0, 3).join(' · ')}</small>
      </div>
    </div>
  </div>;
}


export function StarGuide() {
  return <details className="wj-star-guide" onKeyDown={event => {
    if (event.key === 'Escape' && event.currentTarget.open) {
      event.preventDefault();
      event.currentTarget.open = false;
      event.currentTarget.querySelector('summary')?.focus();
    }
  }} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false; }}>
    <summary aria-label="星体图例" title="星体图例"><CircleHelp size={17} /></summary>
    <div>
      <strong>怎么看这片星河</strong>
      <p>越常聊天，星光越亮。不同特征可以出现在同一颗星上。</p>
      <dl>
        <dt>青色星芒</dt><dd>本月首次出现在聊天记录里</dd>
        <dt>金色星环</dt><dd>首末聊天跨 12 个自然月，至少 6 个月有聊天</dd>
        <dt>蓝紫脉冲</dt><dd>23 时至次日 6 时的消息占比至少 30%，夜聊至少 10 条，聊天至少 3 天</dd>
        <dt>橙红闪光</dt><dd>相隔至少 45 天，又有了消息</dd>
        <dt>渐暗的尾迹</dt><dd>整月没有新消息，星体向外漂移</dd>
        <dt>记忆卫星</dt><dd>点开回忆册章节，或回看聊天活跃的月份</dd>
      </dl>
    </div>
  </details>;
}
