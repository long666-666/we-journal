import { useId, useState } from 'react';
import { Pause, Play, RotateCcw } from 'lucide-react';
import type { Playback } from './useGalaxyPlayback';
import { monthLabel, type GalaxyModel } from '../../domain/galaxyModel';

type Props = {
  model: GalaxyModel;
  index: number | null;
  playback: Playback;
  onPlay: () => void;
  onChange: (month: number | null) => void;
};

export default function GalaxyTimeline({ model, index, playback, onPlay, onChange }: Props) {
  const id = useId();
  const [hover, setHover] = useState<number | null>(null);
  const { months, monthTotals } = model;
  if (!months.length) return null;
  const last = months.length - 1;
  const peak = Math.max(1, ...monthTotals);
  const x = (i: number) => last ? i / last * 1000 : 500;
  const y = (i: number) => 28 - monthTotals[i] / peak * 24;
  const line = monthTotals.map((_, i) => x(i) + ',' + y(i)).join(' ');
  const { scene, speed, changeSpeed, playing } = playback;
  const opening = scene === 'opening';
  const end = scene === 'complete' || scene === 'closing';
  const date = opening ? '序章' : end ? '星河全景' : index === null ? '星河演化' : monthLabel(months[index]);
  const selected = opening ? 0 : index ?? last;
  const preview = hover !== null && hover <= last ? hover : null;
  const previous = preview === null ? null : monthLabel(months[preview]) + ' · ' + monthTotals[preview].toLocaleString('zh-CN') + ' 条';
  return (
    <div className="wj-galaxy-time" aria-label="时间回放">
      <button type="button" className="wj-galaxy-time__play" aria-label={playing ? '暂停时间回放' : '播放时间回放'} title={playing ? '暂停演化' : end ? '重新播放' : '播放星河演化'}
        onClick={onPlay}>{playing ? <Pause size={15} fill="currentColor" /> : scene === 'complete' ? <RotateCcw size={16} /> : <Play size={15} fill="currentColor" />}</button>
      <div className="wj-galaxy-time__date">
        <strong>{date}</strong>
        {scene === 'atlas' ? <small>{months.length} 个月</small> : <button type="button" onClick={() => onChange(null)}>查看全部</button>}
      </div>
      <div className="wj-galaxy-time__track">
        <div className="wj-galaxy-trend" aria-hidden="true">
          <svg viewBox="0 0 1000 30" preserveAspectRatio="none">
            <defs>
              <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
                <stop stopColor="#edb978" stopOpacity=".33" />
                <stop offset="1" stopColor="#edb978" stopOpacity=".015" />
              </linearGradient>
              <clipPath id={id + '-elapsed'}><rect width={x(selected)} height="30" /></clipPath>
            </defs>
            <polyline points={line} fill="none" stroke="#637392" strokeWidth="1" vectorEffect="non-scaling-stroke" />
            <g clipPath={`url(#${id}-elapsed)`}>
              <polygon points={`0,30 ${line} 1000,30`} fill={`url(#${id})`} />
              <polyline points={line} fill="none" stroke="#e6b981" strokeWidth="1.25" vectorEffect="non-scaling-stroke" />
            </g>
          </svg>
          {monthTotals.map((_, i) => (months.length < 72 || i === selected || i === preview) &&
            <i key={months[i]} data-current={i === selected || i === preview} data-past={i <= selected}
              style={{ left: x(i) / 10 + '%', top: y(i) / 30 * 100 + '%' }} />)}
          {preview !== null && <output style={{ left: `clamp(62px, ${x(preview) / 10}%, 100% - 62px)` }}>{previous}</output>}
        </div>
        <input type="range" min={0} max={last} step={1} value={selected} aria-valuetext={date} aria-label="拖动查看某个月的星河"
          onPointerMove={event => {
            const { left, width } = event.currentTarget.getBoundingClientRect();
            setHover(Math.max(0, Math.min(last, Math.round((event.clientX - left - 5) / (width - 10) * last))));
          }}
          onPointerLeave={() => setHover(null)} onPointerCancel={() => setHover(null)}
          onChange={event => onChange(Number(event.currentTarget.value))}
          onClick={event => { if (index === null) onChange(Number(event.currentTarget.value)); }} />
        <span>{months[0].replace('-', '.')}</span><span>{last > 0 && months[last].replace('-', '.')}</span>
      </div>
      <button type="button" className="wj-galaxy-speed" onClick={changeSpeed} title="切换演化速度"
        aria-label={`演化速度 ${speed} 倍，点击切换`}>{speed}×</button>
    </div>
  );
}
