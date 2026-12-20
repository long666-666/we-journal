import type { JournalTheme } from '../../domain/journalTheme'

const months = ['Jan.', 'Feb.', 'Mar.', 'Apr.', 'May', 'Jun.', 'Jul.', 'Aug.', 'Sep.', 'Oct.', 'Nov.', 'Dec.']

export function JournalDate({ first, last }: { first: string; last: string }) {
  if (!first) return <span className="journal-date">Dear diary,</span>
  const month = (iso: string) => months[Number(iso.slice(5, 7)) - 1] ?? ''
  const day = (iso: string) => Number(iso.slice(8, 10))
  const years = first.slice(0, 4) !== last.slice(0, 4)
  if (years) return <span className="journal-date journal-date--range">{first.replaceAll('-', '.')} – {last.replaceAll('-', '.')}</span>
  return <span className="journal-date">
    {month(first)} {day(first)}
    {last && last !== first && <> – {first.slice(0, 7) === last.slice(0, 7) ? '' : month(last) + ' '}{day(last)}</>}
    <small>{last.slice(0, 4)}</small>
  </span>
}

export function Flourish() {
  return <svg className="journal-flourish" viewBox="0 0 75 40" fill="none" stroke="currentColor" strokeLinecap="round"
    strokeLinejoin="round" strokeWidth="2.3" aria-hidden="true">
    <path d="M3 30Q23 22 48 29Q57 31 60 24C64 16 51 13 53 22C55 31 69 23 72 14M16 35Q26 32 36 33"/>
    <path d="M33 3Q34 12 42 13Q34 14 32 23Q31 14 23 13Q31 12 33 3Z" fill="var(--journal-marker)"/>
  </svg>
}

export function PaperStamp({ motif, variant }: { motif?: JournalTheme['motif']; variant: number }) {
  if (motif === 'plain') return null
  const icon = !motif || motif === 'postal' ? ['botanical', 'stars', 'hearts'][variant % 3] : motif
  return <svg viewBox="0 0 155 90" className="journal-stamp" aria-hidden="true" fill="none">
    <g transform="rotate(9 109 44)" strokeLinecap="round" strokeLinejoin="round">
      <path d="M78 8H144V80H78Z" fill="#fffdf4" stroke="#fffdf4" strokeWidth="6" strokeDasharray="4 5"/>
      <path d="M81 11H141V77H81Z" fill="var(--journal-stamp-paper)" stroke="var(--journal-accent)" strokeWidth="1.25"/>
      <path d="M84 14H138V74H84Z" stroke="var(--journal-accent)" strokeWidth=".7"/>
      {icon === 'botanical' ? <g stroke="#526249" strokeWidth="1.7">
        <path d="M111 34Q107 48 117 67M113 56Q99 57 96 48Q107 47 113 56M114 62Q128 57 128 47Q116 49 114 62" fill="#8c9f66"/>
        <path d="M111 35C95 17 92 35 105 36C86 36 99 50 106 41C99 56 117 52 112 43C121 54 130 41 117 38C134 34 122 23 115 33C117 17 103 20 111 35Z" fill="#fffcef"/>
        <circle cx="111" cy="37" r="5.3" fill="#f6b342" stroke="#ad633e"/>
      </g> : icon === 'stars' ? <g stroke="#674d41" strokeWidth="1.6">
        <path d="M119 24C95 29 99 60 128 51C110 72 85 50 97 31Q104 21 119 24Z" fill="#f7c255"/>
        <path d="M120 29Q121 37 129 38Q121 40 120 47Q119 39 112 38Q119 37 120 29ZM99 55L99 63M95 59L103 59" fill="#fffbe7"/>
      </g> : <g stroke="#87473a" strokeWidth="1.9">
        <path d="M111 62C104 54 91 48 92 37C93 25 104 24 111 34C121 20 135 31 129 43C126 50 116 56 111 62Z" fill="#dd765f"/>
        <path d="M97 38Q97 33 101 33" stroke="#fff6dc" strokeWidth="3"/>
      </g>}
    </g>
    <g stroke="var(--journal-stamp-ink)" strokeWidth="1.6" opacity=".8" strokeLinecap="round">
      {[0, 7, 14].map(offset => <path key={offset} d="M5 43C26 33 37 54 63 43S88 40 97 42" transform={'translate(0 ' + offset + ')'}/>)}
    </g>
  </svg>
}

export function FooterSprig() {
  return <svg aria-hidden="true" className="journal-sprig" viewBox="0 0 88 42" stroke="currentColor" strokeLinecap="round"
    strokeLinejoin="round" fill="none" strokeWidth="2">
    <path d="M3 36Q35 17 82 13M38 22Q28 15 27 6Q42 9 38 22M55 17Q58 5 72 4Q67 16 55 17M24 26Q36 35 48 30Q40 21 24 26M59 17Q71 29 81 24Q72 15 59 17" fill="var(--journal-stamp-paper)"/>
    <path d="M14 30Q7 16 13 14Q20 14 14 30Z"/>
  </svg>
}
