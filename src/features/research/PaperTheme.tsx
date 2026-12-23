import { useId, useRef } from 'react'
import { Check, ChevronDown, X } from 'lucide-react'
import './paper-themes.css'

export const paperThemes = [
  { id:'love', name:'玫瑰手记', imprint:'Love Nature' },
  { id:'classic', name:'经典期刊', imprint:'The Journal' },
  { id:'science', name:'科学蓝', imprint:'Science' },
  { id:'editorial', name:'日系杂志', imprint:'日々の記録' },
  { id:'archive', name:'复古档案', imprint:'Archive' },
  { id:'gaming', name:'电竞研究', imprint:'Game Lab' },
] as const
export type PaperThemeId = typeof paperThemes[number]['id']
const key = 'wejourney.research.paper-theme.v1'

export function readPaperTheme(): PaperThemeId {
  try {
    const saved = localStorage.getItem(key)
    return paperThemes.find(theme=>theme.id===saved)?.id ?? 'love'
  } catch { return 'love' }
}

function Miniature({ label,edition }: { label:string;edition:PaperThemeId }) {
  const bars=edition==='classic'||edition==='gaming'
  const dots=edition==='science'||edition==='editorial'
  return <span aria-hidden="true" className="rp-theme-proof">
    <b>{label}</b>
    <span className="rp-proof-lines" />
    <svg viewBox="0 0 120 30" fill="none">
      <path d="M1 27H119 M1 16H119 M1 5H119" stroke="var(--rp-faint)" strokeWidth=".75"/>
      {bars ? [8,14,10,19,24,13,19,10].map((h,i)=><g key={i} transform={'translate('+(3+i*15)+',27)'}>
        <rect y={-h} width="5" height={h} fill="var(--rp-rose)" />
        <rect x="6" y={h/2-23} width="5" height={23-h/2} fill="var(--rp-blue)" opacity=".76" />
      </g>) : dots ? <>
        <path d="M3 25L116 5" stroke="var(--rp-ink)" opacity=".65" strokeWidth=".9"/>
        {Array.from({length:32},(_,i)=><circle key={i} cx={i*3.54+5} cy={19-i*.45+Math.sin(i*1.8)*5+Math.cos(i*2.4)*3}
          r={i%3===0?2.4:1.7} fill={i%4===0?'var(--rp-blue)':'var(--rp-rose)'} opacity=".77" />)}
      </> : <>
        <path d="M2 25L20 18L34 21L54 8L72 16L92 10L117 3V27H2Z" fill="var(--rp-rose)" opacity=".13"/>
        <path d="M2 25L20 18L34 21L54 8L72 16L92 10L117 3" stroke="var(--rp-rose)" strokeWidth="2"/>
        <path d="M2 20L20 22L34 12L54 16L72 10L92 20L117 13" stroke="var(--rp-blue)" strokeWidth="1.6"/>
        <circle cx="117" cy="3" r="2.4" fill="var(--rp-rose)"/>
      </>}
    </svg>
  </span>
}

export default function PaperTheme({value,onChange,disabled=false}: {
  value:PaperThemeId; onChange:(t:PaperThemeId)=>void; disabled?:boolean
}) {
  const dialog=useRef<HTMLDialogElement>(null)
  const heading=useId()
  const active=paperThemes.find(theme=>theme.id===value)??paperThemes[0]
  function choose(theme:PaperThemeId) {
    try { localStorage.setItem(key,theme) } catch { /* Switching is still available for this session. */ }
    onChange(theme)
    dialog.current?.close()
  }
  return <>
    <button type="button" disabled={disabled} aria-haspopup="dialog" className={'rp-theme-picker rp-theme-'+active.id}
      onClick={()=>{
        dialog.current?.showModal()
        dialog.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus({preventScroll:true})
      }}>
      <span aria-hidden="true"><i/><i/><i/></span>主题 · {active.name}<ChevronDown size={14}/>
    </button>
    <dialog ref={dialog} className="rp-theme-browser" aria-labelledby={heading}
      onClick={e=>{if(e.target===e.currentTarget)dialog.current?.close()}}>
      <div>
        <header><h3 id={heading}>报告主题</h3><button type="button" aria-label="关闭主题选择" onClick={()=>dialog.current?.close()}><X size={18}/></button></header>
        <div className="rp-theme-options">
          {paperThemes.map(theme=><button key={theme.id} type="button" className={'rp-theme-'+theme.id}
            aria-pressed={theme.id===active.id} onClick={()=>choose(theme.id)}>
            <Miniature label={theme.imprint} edition={theme.id}/>
            <span>{theme.name}{theme.id===active.id&&<Check size={15} strokeWidth={2.5}/>}</span>
          </button>)}
        </div>
        <p>切换主题会保留正文和数据，导出时沿用所选样式。</p>
      </div>
    </dialog>
  </>
}
