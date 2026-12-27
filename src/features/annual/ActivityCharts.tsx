type ActivityProps = { year: number; daily: number[] };

const ink = '#172F43';
const teal = '#286F70';
const accent = '#993F35';
const rule = '#B8C5C6';
const number = new Intl.NumberFormat('en-US');
const figures = 'Georgia, "Times New Roman", serif';
const pad = (value: number) => String(value).padStart(2, '0');
const dayMs = 86_400_000;

// UTC is only used to address civil calendar days, never to reinterpret message times.
function calendarData({ year, daily }: ActivityProps) {
  const start = Date.UTC(year, 0, 1);
  const months = Array.from({ length: 13 }, (_, month) => (Date.UTC(year, month, 1) - start) / dayMs);
  const offset = (new Date(start).getUTCDay() + 6) % 7;
  const counts = Array.from({ length: months[12] }, (_, i) =>
    Number.isFinite(daily[i]) ? Math.max(0, Math.trunc(daily[i])) : 0);
  const days = counts.map((count, i) => {
    const date = new Date(start + i * dayMs);
    const month = date.getUTCMonth();
    const label = `${pad(month + 1)}.${pad(date.getUTCDate())}`;
    return { count, month, label, title: `${year}.${label} · ${number.format(count)} 条` };
  });
  return { days, months, offset, counts };
}

/** The centre always holds the annotation, including on a crowded December/January boundary. */
export function YearRing({ year, daily }: ActivityProps) {
  const { days, months, counts } = calendarData({ year, daily });
  const max = Math.max(...counts);
  const peak = max > 0 ? counts.indexOf(max) : -1;
  const ties = max > 0 ? counts.filter(n => n === max).length : 0;
  const peakText = peak < 0 ? '全年无记录' : `峰值 ${days[peak].label}`;
  const peakValue = peak < 0 ? '0 条' : `${number.format(max)} 条`;
  const details = ties > 1 ? `，共 ${ties} 天并列，标出首次` : '';
  const title = `${year} 年每日消息量，${peakText}，${peakValue}${details}`;
  const step = 360 / days.length;
  // January is centred at twelve o'clock. Month widths follow the actual number of days.
  const angle = (index: number) => (index - months[1] / 2) * step;
  const inner = 45;
  const outer = 109;
  const monthsInk = [ink, teal, '#45677D'];

  return <svg viewBox="0 0 320 280" width="100%" role="img" aria-label={title}
    style={{ display: 'block', height: 'auto' }} xmlns="http://www.w3.org/2000/svg">
    <title>{title}</title>
    <g transform="translate(160 140)">
      {[0, 1, 2, 3, 4].map(n => <circle key={n} r={inner + (outer - inner) * n / 4}
        fill="none" stroke={rule} strokeWidth={n === 0 ? 0.8 : 0.55} strokeDasharray={n ? '1.6 2' : undefined} />)}
      {months.slice(0, 12).map((start, month) => {
        const middle = angle((start + months[month + 1]) / 2) * Math.PI / 180;
        return <g key={month}>
          <line transform={`rotate(${angle(start)})`} x1="0" x2="0" y1={-inner} y2="-115"
            stroke={rule} strokeWidth="0.65" />
          <text x={Math.sin(middle) * 125} y={-Math.cos(middle) * 125 + 3.5}
            textAnchor="middle" fill={ink} fontSize="10.5">{pad(month + 1)}月</text>
        </g>;
      })}
      {days.map(({ count, month, title: label }, i) => {
        const height = max ? (outer - inner) * count / max : 0;
        const color = i === peak ? accent : monthsInk[month % monthsInk.length];
        return <g key={i} transform={`rotate(${angle(i + 0.5)})`}>
          <title>{label}</title>
          <line x1="0" x2="0" y1="-111.5" y2={i % 7 === 0 ? -115 : -113.25}
            stroke={i === peak ? accent : '#7D96A4'} strokeWidth="0.62" />
          {count > 0 && <line x1="0" x2="0" y1={-inner} y2={-inner - height}
            stroke={color} strokeWidth={i === peak ? 1.7 : 0.88} strokeLinecap="round" />}
          {i === peak && <circle cy={-outer} r="2.45" fill={accent} />}
          <path d={`M -0.39 -${inner} L -1 -115 H 1 L 0.39 -${inner} Z`} fill="transparent" />
        </g>;
      })}
      <g textAnchor="middle">
        <text y="-7" fontFamily={figures} fontSize="24" fontWeight="bold" fill={ink}>{year}</text>
        <path d="M-18 0 H18" stroke={rule} strokeWidth="0.65" />
        <text y="13" fill={peak < 0 ? ink : accent} fontSize="10">{peakText}</text>
        <text y="26" fontSize={Math.min(11, 106 / peakValue.length)} fill={ink}>{peakValue}</text>
      </g>
    </g>
  </svg>;
}

// Quartiles of non-empty days keep sparse archives legible. Collapse duplicate cut points
// so that a small archive (e.g. only 1 or 2 messages per day) has no empty legend bins.
function calendarScale(counts: number[]) {
  const active = counts.filter(n => n > 0).sort((a, b) => a - b);
  const cuts = active.length
    ? [...new Set([1, 2, 3, 4].map(q => active[Math.ceil(active.length * q / 4) - 1]))]
    : [];
  const colors = ['#BBD9DC', '#77B5B4', teal, ink];
  const bins = cuts.map((max, i) => {
    const min = (cuts[i - 1] ?? 0) + 1;
    const label = min === max ? String(max) : `${min}–${max}`;
    const color = colors[cuts.length === 1 ? 2 : Math.round(i * 3 / (cuts.length - 1))];
    return { max, label, color };
  });
  return { active: active.length, bins: [{ max: 0, label: '0', color: '#E5E8E7' }, ...bins] };
}

export function AnnualCalendar({ year, daily }: ActivityProps) {
  const { days, months, offset, counts } = calendarData({ year, daily });
  const { active, bins } = calendarScale(counts);
  const weeks = Math.ceil((days.length + offset) / 7);
  const step = 605 / weeks;
  const x = (i: number) => 33 + step * Math.floor((offset + i) / 7);
  const title = `${year} 年聊天日历，全年 ${days.length} 天中有 ${active} 天留下消息`;
  const legendWidth = bins.reduce((width, bin) => width + 29 + 5.9 * bin.label.length, 0);
  const legendScale = Math.min(1, 440 / legendWidth);

  return <svg viewBox="0 0 640 115" width="100%" role="img" aria-label={title}
    style={{ display: 'block', height: 'auto' }} xmlns="http://www.w3.org/2000/svg">
    <title>{title}</title>
    <g fill={ink} fontSize="10">
      {months.slice(0, 12).map((start, m) => <text key={m}
        x={(x(start) + x(months[m + 1] - 1) + step) / 2} y="11" textAnchor="middle">{m + 1} 月</text>)}
      {Array.from('一二三四五六日', (name, i) => <text key={name} x="26" y={24.5 + i * 10.5}
        textAnchor="end" fontSize="9.5">周{name}</text>)}
    </g>
    {days.map(({ count, title: label }, i) =>
      <rect key={i} x={x(i)} y={16.5 + (offset + i) % 7 * 10.5} width={step - 1.2} height="9.3"
        fill={bins.find(bin => count <= bin.max)?.color}><title>{label}</title></rect>)}
    <text x="33" y="108" fill={ink} fontSize="9.8">活跃天数　{active} / {days.length}</text>
    <g transform={`translate(${638 - legendWidth * legendScale} 108) scale(${legendScale})`}>
      <text x="-12" textAnchor="end" fill={ink} fontSize="9.5">每日消息数（条）</text>
      {bins.map(({ color, label }, i) => {
        const left = bins.slice(0, i).reduce((width, bin) => width + 29 + 5.9 * bin.label.length, 0);
        return <g key={label} transform={`translate(${left} 0)`}>
          <rect y="-8" width="9" height="9" fill={color} />
          <text x="13" fill={ink} fontFamily={figures} fontSize="10">{label}</text>
        </g>;
      })}
    </g>
  </svg>;
}
