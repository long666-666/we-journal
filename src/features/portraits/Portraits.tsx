import { useMemo, useState } from 'react'
import { ArrowUpRight, BookOpen, Check, ChevronDown, ChevronRight, CircleUserRound, Clock3, Feather, HeartHandshake, Image as ImageIcon, LockKeyhole, LockKeyholeOpen, MessageCircle, PanelTopOpen, PenLine, Plus, Search, Sparkles, Square, Trash2, UserRound, X } from 'lucide-react'
import type { Archive, Contact, Message } from '../../domain/types'
import { usePortrait, type PortraitMemory } from '../../domain/portraits'
import { formatWorkEstimate } from '../../domain/workEstimate'
import { publicAsset } from '../../domain/publicAsset'
import { Avatar } from '../overview/Overview'
import { CharacterStudio, useCharacterArt } from './CharacterStudio'
import { AnalysisDialog, EditMemory, EvidenceDialog, PortraitDialog, formatNumber, kinds, readableError, sources, statuses, type EditorSeed } from './PortraitDialogs'
import './portraits.css'

type Props = {
  archive: Archive
  demo: boolean
  selectedId?: string
  onSelect: (id:string) => void
  onOpenChat: (contactId:string, messageId:string) => void
  onOpenJournal: (contactId:string) => void
  onBackground: (contactId:string) => void
  onImport: () => void
  genderSummary: (id:string) => string
}
type MemoryKind = PortraitMemory['kind']
type MemoryAction = 'edit'|'delete'|'evidence'
type Popup = { type:'analyze' } | { type:'editor'; seed:EditorSeed } | { type:'delete'|'evidence'; record:PortraitMemory }
const tabs = { profile:'人物档案', timeline:'交往时间线', shared:'共同记忆', all:'全部记录' }
type View = keyof typeof tabs
const shared: MemoryKind[] = ['plan','joke','interest','event']
const profileKinds: MemoryKind[] = ['fact','impression','relationship']
const displayDate = (s:string) => s.slice(0,10).replaceAll('-','.')
const latestFirst = (a:PortraitMemory,b:PortraitMemory) => (b.last||b.first).localeCompare(a.last||a.first)
const firstDate = (m:PortraitMemory) => m.first || m.last || ''
const onTimeline = (m:PortraitMemory) => ['event','plan','joke','relationship'].includes(m.kind) || !!firstDate(m)
// Preserve a reader's place when following an original message and returning.
const lastView = new Map<string,View>()
const byDate = (a:PortraitMemory,b:PortraitMemory) => (firstDate(a) || 'z').localeCompare(firstDate(b) || 'z')

type CardProps = {
  memory:PortraitMemory; name:string; action:(type:MemoryAction,m:PortraitMemory)=>void; busy:boolean
  change:(m:PortraitMemory)=>void
}
function MemoryCard({memory:m,name,action,busy,change}:CardProps) {
  const role=m.subject==='self'?'我':m.subject==='other'?name:'我们俩'
  const date=[...new Set([m.first,m.last].filter(Boolean))].map(displayDate).join(' — ')
  return <article className="pt-card" data-kind={m.kind}>
    <div className="pt-meta">
      <span className="pt-tag">{kinds[m.kind]}</span>
      <span className="pt-who">{role}</span>
      {!!date && <span className={'pt-date'+(m.first&&m.last&&m.first!==m.last?' pt-date-span':'')}>{date}</span>}
      <div className="pt-actions">
        <button className="pt-icon" aria-label={(m.locked?'解锁':'锁定')+'记忆 · '+m.title} aria-pressed={m.locked}
          title={m.locked ? '已锁定，分析不会覆盖。点击解锁' : '锁定，防止分析覆盖'} disabled={busy} onClick={()=>change({...m,locked:!m.locked})}>
          {m.locked?<LockKeyhole size={15}/>:<LockKeyholeOpen size={15}/>}
        </button>
        <button className="pt-icon" title="编辑记忆" aria-label={'编辑记忆 · '+m.title} disabled={busy} onClick={()=>action('edit',m)}><PenLine size={15}/></button>
        <button className="pt-icon" title="删除记忆" aria-label={'删除记忆 · '+m.title} disabled={busy} onClick={()=>action('delete',m)}><Trash2 size={15}/></button>
      </div>
    </div>
    <h4>{m.title}</h4>
    {m.description!==m.title && <p>{m.description}</p>}
    <footer>
      <span>{sources[m.source]}</span>
      {(m.status!=='unknown' || shared.includes(m.kind)) && <span className="pt-status" data-status={m.status}>{statuses[m.status]}</span>}
      {!!m.evidenceIds.length && <button className="pt-plain pt-original" onClick={()=>action('evidence',m)}>
        <MessageCircle size={14}/>{m.evidenceIds.length} 条原话<ChevronRight size={13}/>
      </button>}
      {m.gender ? <span className="pt-usage">自述线索 · 配图以双方背景为准</span> : <div className="pt-usage">
        <button aria-pressed={m.forWriting} disabled={busy} title={m.forWriting?'点击取消用于日记':'点击用于日记'}
          aria-label={'用于日记 · '+m.title} onClick={()=>change({...m,forWriting:!m.forWriting})}>
          <Feather size={13}/>日记{m.forWriting&&<Check size={12}/>}
        </button>
        <button aria-pressed={m.forImage} disabled={busy} title={m.forImage?'点击取消用于生图':'点击用于生图'}
          aria-label={'用于生图 · '+m.title} onClick={()=>change({...m,forImage:!m.forImage})}>
          <ImageIcon size={13}/>生图{m.forImage&&<Check size={12}/>}
        </button>
      </div>}
    </footer>
  </article>
}

function Profile({ contact, props, messages }: { contact:Contact; props:Props; messages:Message[] }) {
  const { archive, demo, onOpenChat, onOpenJournal, onBackground, genderSummary } = props
  const portrait = usePortrait(archive,contact.id,demo)
  const art = useCharacterArt(contact.id,demo)
  const scene = art?.value?.image || contact.portrait
  const { memories, ready, error, progress, totalCount, newCount, save, analyze, cancel, remove } = portrait
  const viewKey = JSON.stringify([demo,contact.id])
  const [view,setView] = useState<View>(()=>lastView.get(viewKey)??'profile')
  const [dialog,show] = useState<Popup>()
  const [query,search] = useState('')
  const [filter,byKind] = useState<MemoryKind|''>('')
  const [limit,more] = useState(40)
  const [oldest,setOldest] = useState(true)
  const [failure,fail] = useState('')
  const [busy,working] = useState(false)
  const [expanded,expand] = useState<MemoryKind[]>([])
  const [recent,markRecent] = useState('')
  const [notice,notify] = useState('')
  const running = progress?.status==='running'
  const messageIndex = useMemo(()=>new Map(messages.map(m=>[m.id,m])),[messages])
  const list = useMemo(()=>[...memories].sort((a,b)=>Number(b.id===recent)-Number(a.id===recent)||latestFirst(a,b)),[memories,recent])
  const timeline = useMemo(()=>list.filter(onTimeline).sort(byDate),[list])
  const collection = useMemo(()=>list.filter(m=>shared.includes(m.kind)),[list])
  const counts = { profile:0,timeline:timeline.length,shared:collection.length,all:list.length }
  const availableKinds = view==='shared'?shared:Object.keys(kinds) as MemoryKind[]
  const visible = useMemo(()=>{
    let result = view==='timeline' ? timeline : view==='shared'?collection:list
    if (view==='timeline' && !oldest) result=[...result].reverse()
    const term=query.trim().toLocaleLowerCase()
    return result.filter(m=>(!filter||m.kind===filter)&&(!term||[m.title,m.description,kinds[m.kind],statuses[m.status]].join(' ').toLocaleLowerCase().includes(term)))
  },[view,timeline,collection,list,oldest,query,filter])
  const range = [...new Set([messages[0]?.at,messages.at(-1)?.at].filter((at): at is string=>!!at).map(displayDate))].join(' — ')
  const close = () => show(undefined)
  const add = (kind:MemoryKind = view==='timeline'?'event':view==='shared'?'plan':'fact')=>show({type:'editor',seed:{kind}})
  function switchView(next:View) {
    lastView.set(viewKey,next)
    setView(next); search(''); byKind(''); more(40); notify('')
  }
  function action(type:MemoryAction,record:PortraitMemory) {
    fail('')
    if (type==='edit') show({type:'editor',seed:{kind:record.kind,id:record.id}})
    else show({type,record})
  }
  async function change(m:PortraitMemory) {
    working(true); fail(''); notify('')
    try { await save(m) } catch(e) { fail(readableError(e)) } finally { working(false) }
  }
  async function submit(m:PortraitMemory) {
    await save(m)
    fail('')
    markRecent(m.id)
    const belongs = view==='profile'?profileKinds.includes(m.kind):view==='shared'?shared.includes(m.kind):view!=='timeline'||onTimeline(m)
    if (!belongs || filter&&filter!==m.kind || query) switchView('all')
    else if (view==='timeline') more(n=>Math.max(n,timeline.length+1))
    notify('已保存「'+m.title+'」。')
  }
  async function destroy(record:PortraitMemory) {
    working(true); fail('')
    try { await remove(record.id); close(); notify('已删除这条记忆，原始聊天已保留。') }
    catch(e) { fail(readableError(e)) } finally { working(false) }
  }
  function start(full:boolean) {
    close(); fail(''); notify('')
    void analyze(full).catch(e=>fail(readableError(e)))
  }
  const card = (m:PortraitMemory)=><MemoryCard key={m.id} memory={m} name={contact.name}
    change={change} action={action} busy={busy}/>
  const base=genderSummary(contact.id)
  const profile = base.replace('/self','').replace('好友/other','好友')
    .replaceAll('性别未确定','性别待确认').replace(/性别([男女])(?=[，。])/g,'$1性')
  return <div className="pt-main">
    <header className={'pt-hero'+(scene?' has-portrait':'')+(art?.value?' has-character-art':'')}>
      <img className="pt-scene" src={scene || publicAsset('/art/postcard.webp')} alt=""/>
      <div className="pt-identity">
        <Avatar contact={contact} size={72}/><div>
          <h2>{contact.name}</h2>
          <div>{formatNumber(messages.length)} 条消息<span>·</span>{formatNumber(list.length)} 条记忆</div>
        </div>
      </div>
      {!!range && <div className="pt-range"><Clock3 size={15}/>{range}</div>}
      <div className="pt-hero-actions">
        <button className="button pt-analyze" disabled={!ready||running||!totalCount}
          onClick={()=>show({type:'analyze'})}><Sparkles size={16}/>{running?'分析中…':newCount&&newCount<totalCount?'更新画像':'AI 分析画像'}</button>
        <button className="button" disabled={!ready||busy} onClick={()=>add()}><Plus size={16}/>添加记忆</button>
        <button className="pt-plain" onClick={()=>onOpenJournal(contact.id)}><BookOpen size={16}/>回忆册<ArrowUpRight size={14}/></button>
      </div>
    </header>
    {progress && <div className="pt-progress" data-state={progress.status} role="status">
      {running && <progress max={Math.max(progress.total,1)} value={progress.done}/>}
      <span>{running && !progress.done && progress.total>0 && <b>共 {progress.total} 批　</b>}{progress.detail}</span>
      {running && <button className="button" onClick={cancel}><Square size={12}/>停止分析</button>}
      {progress.estimate && <small className="pt-progress-budget">开始前预估　{formatWorkEstimate(progress.estimate)}</small>}
    </div>}
    {newCount>0 && newCount<totalCount && !running && <div className="pt-note pt-update">还有 {formatNumber(newCount)} 条新消息未分析。</div>}
    {(error||failure) && (failure||error)!==progress?.detail && dialog?.type!=='delete' && <p role="alert">{failure||error}</p>}
    {notice && <div className="pt-saved" role="status"><Check size={16}/><span>{notice}</span><button className="pt-icon" aria-label="隐藏提示" onClick={()=>notify('')}><X size={15}/></button></div>}
    <nav className="pt-tabs" aria-label="人物画像板块">
      {(Object.keys(tabs) as View[]).map(key=><button type="button" key={key} aria-current={key===view?'page':undefined}
        onClick={()=>switchView(key)}>{tabs[key]}{counts[key]>0 && <sup>{counts[key]}</sup>}</button>)}
    </nav>
    {!ready ? <p className="pt-note" role="status">{error?'暂时无法打开这份档案。':'正在读取本机档案…'}</p> : view==='profile' ? <>
      <section className="pt-basics">
        <div><h3><CircleUserRound size={20}/>双方背景</h3><p>{profile || '双方的性别还未确认。'}</p></div>
        <button className="button" onClick={()=>onBackground(contact.id)}><PenLine size={15}/>编辑性别</button>
      </section>
      <CharacterStudio contact={contact} demo={demo} messages={messages} base={base} current={art?.value} memories={memories}/>
      {profileKinds.map(kind=>{
        const records=list.filter(m=>m.kind===kind)
        const Icon=kind==='fact'?UserRound:kind==='impression'?Feather:HeartHandshake
        const opened=expanded.includes(kind)
        return <section className="pt-block" key={kind}>
          <header><h3><Icon size={19}/>{kinds[kind]}{!!records.length && <small>{records.length}</small>}</h3>
            <button className="pt-plain" onClick={()=>add(kind)} aria-label={'添加'+kinds[kind]}><Plus size={15}/>添加</button>
          </header>
          {records.length ? <div className="pt-list">{records.slice(0,opened?records.length:3).map(card)}
            {records.length>3 && <button className="pt-plain pt-more" onClick={()=>expand(old=>opened?old.filter(v=>v!==kind):[...old,kind])}>
              {opened?'收起':'展开其余 '+(records.length-3)+' 条'}<ChevronDown size={15}/></button>}</div>
            : <button className="pt-add-line" onClick={()=>add(kind)}>
              <span>{kind==='fact'?'记下对方的身份、学习经历，或你想补充的生活细节。':kind==='impression'?'对方有哪些说话习惯，哪件小事让你印象深刻？':'你们怎么认识的？平时怎样称呼彼此？'}</span><ChevronRight size={16}/>
            </button>}
        </section>
      })}
      {!!collection.length && <button className="pt-plain pt-next" onClick={()=>switchView('shared')}>查看 {collection.length} 条共同记忆<ChevronRight size={16}/></button>}
    </> : <>
      <div className="pt-filter">
        <label className="pt-search"><Search size={16}/><input type="search" aria-label="搜索记忆" placeholder="搜索记忆" value={query} onChange={e=>{search(e.target.value);more(40)}}/></label>
        <select aria-label="按分类筛选" value={filter} onChange={e=>{byKind(e.target.value as MemoryKind|'');more(40)}}>
          <option value="">全部分类</option>{availableKinds.map(k=><option value={k} key={k}>{kinds[k]}</option>)}
        </select>
        {view==='timeline' && <button className="pt-plain" onClick={()=>setOldest(!oldest)}>{oldest?'从最早开始':'从最近开始'}<ChevronDown size={14}/></button>}
      </div>
      {!visible.length ? <div className="pt-empty">
        {view==='timeline'?<Clock3 size={28}/>:<PanelTopOpen size={28}/>}
        {query||filter ? <><p>没有匹配的记忆。</p><button className="pt-plain" onClick={()=>{search('');byKind('')}}>清空筛选</button></>
          : <><h3>{view==='timeline'?'还没有留下时间线':'还没有记忆'}</h3><p>可以从聊天里分析，也可以先手动写下一件事。</p>
            <button className="button" onClick={()=>add()}><Plus size={16}/>写一条记忆</button></>}
      </div> : <div className={view==='timeline'?'pt-timeline':'pt-list'}>
        {visible.slice(0,limit).map((m,i)=>{
          if (view!=='timeline') return card(m)
          const date=firstDate(m),year=date.slice(0,4)
          return <div key={m.id} className="pt-stop">
            {(!i||year!==firstDate(visible[i-1]).slice(0,4))&&<h3>{year||'日期待补'}</h3>}
            <div><time>{date?displayDate(date).slice(5):'—'}</time>{card(m)}</div>
          </div>
        })}
        {visible.length>limit && <button className="pt-plain pt-more" onClick={()=>more(n=>n+40)}>查看更多<ChevronDown size={15}/></button>}
      </div>}
    </>}
    {dialog?.type==='analyze' && <AnalysisDialog {...portrait} close={close} contact={contact} demo={demo} start={start}/>}
    {dialog?.type==='editor' && <EditMemory seed={dialog.seed} record={list.find(m=>m.id===dialog.seed.id)}
      contact={contact} close={close} save={submit}/>}
    {dialog?.type==='evidence' && <EvidenceDialog memory={dialog.record} contact={contact} messages={messageIndex}
      close={close} open={id=>onOpenChat(contact.id,id)}/>}
    {dialog?.type==='delete' && <PortraitDialog title="删除记忆" close={close} busy={busy}>
      <div className="pt-form">
        <p>确定删除「{dialog.record.title}」吗？原始聊天和已生成的回忆册都会保留。</p>
        {failure&&<p role="alert">{failure}</p>}
        <footer><button className="button" disabled={busy} onClick={close}>取消</button>
          <button className="button accent-button" disabled={busy} onClick={()=>void destroy(dialog.record)}>确认删除</button></footer>
      </div>
    </PortraitDialog>}
  </div>
}

export default function Portraits(props:Props) {
  const { archive, selectedId, onSelect, onImport }=props
  const [query,search]=useState('')
  const friends=useMemo(()=>archive.contacts.filter(c=>c.kind==='private'),[archive.contacts])
  const active=friends.find(c=>c.id===selectedId) ?? friends[0]
  const matches=friends.filter(c=>c.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))
  const data=useMemo(()=>{
    const counts=new Map<string,number>()
    const messages:Message[]=[]
    for(const m of archive.messages) {
      counts.set(m.contactId,(counts.get(m.contactId)??0)+1)
      if(m.contactId===active?.id) messages.push(m)
    }
    return {counts, messages:messages.sort((a,b)=>a.at.localeCompare(b.at))}
  },[archive.messages,active?.id])
  if(!active) return <div className="workspace pt"><div className="pt-empty panel">
    <CircleUserRound size={36}/><h3>先选择一段私聊</h3><p>导入聊天后，就能整理你和好友的背景与共同记忆。</p>
    <button className="button accent-button" onClick={onImport}>导入聊天</button>
  </div></div>
  return <div className="workspace pt">
    <div className="pt-columns">
      <aside className="pt-contacts panel">
        <header><h2>我的好友</h2><span>{friends.length} 位</span></header>
        <label className="pt-search"><Search size={16}/><input type="search" value={query} aria-label="搜索好友" placeholder="搜索好友" onChange={e=>search(e.target.value)}/></label>
        <div>
          {matches.map(c=><button key={c.id} onClick={()=>onSelect(c.id)} aria-current={c.id===active.id?'true':undefined}>
            <Avatar contact={c} size={37}/><span><strong>{c.name}</strong><small>{formatNumber(data.counts.get(c.id)??0)} 条消息</small></span>
            {c.id===active.id&&<ChevronRight size={15}/>}
          </button>)}
          {!matches.length&&<p className="pt-note">没有找到这位好友。</p>}
        </div>
      </aside>
      <label className="pt-mobile">选择好友<select aria-label="选择好友" value={active.id} onChange={e=>onSelect(e.target.value)}>{friends.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
      <Profile key={JSON.stringify([props.demo,active.id])} contact={active} props={props} messages={data.messages}/>
    </div>
  </div>
}
