import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Check, ChevronRight, ImagePlus, Palette, RefreshCw, Sparkles, Trash2, X } from 'lucide-react'
import { loadPortrait, type PortraitMemory } from '../../domain/portraits'
import { portraitKey, watchBooks } from '../../domain/portrait/storage'
import {
  generateCharacterArt, loadCharacterArt, portraitPlan, portraitProfile, portraitStyles, saveCharacterArt,
  usableCharacter, watchCharacterArt, type CharacterArt, type PortraitStyle,
} from '../../domain/portrait/characterArt'
import type { Contact, Message } from '../../domain/types'
import './character-studio.css'

type Props={
  contact:Contact; demo:boolean; messages:Message[]; base:string; compact?:boolean
  title?:string
  current?:CharacterArt; memories?:PortraitMemory[]
}
const message=(e:unknown)=>e instanceof Error?e.message:'保存失败，请重试。'

export function useCharacterArt(contactId:string,demo:boolean) {
  const key=portraitKey(contactId,demo)
  const [state,set]=useState<{key:string;value?:CharacterArt;error?:string}>()
  useEffect(()=>{
    let run=0
    const refresh=()=>{
      const token=++run
      void loadCharacterArt(contactId,demo).then(value=>{
        if(token===run)set({key,value})
      }).catch(e=>{if(token===run)set({key,error:message(e)})})
    }
    const unwatch=watchCharacterArt(owner=>{if(key===owner)refresh()})
    refresh()
    return ()=>{run++;unwatch()}
  },[key,contactId,demo])
  return state?.key===key?state:undefined
}

function StudioDialog({contact,demo,base,messages,memories,current,close}:Props&{memories:PortraitMemory[];close:()=>void}){
  const dialog=useRef<HTMLDialogElement>(null)
  const heading=useId()
  const controller=useRef<AbortController|undefined>(undefined)
  const profile=useMemo(()=>portraitProfile(memories,base,contact.name),[memories,base,contact.name])
  const [selected,choose]=useState(()=>new Set(profile.features.filter(f=>!current||current.sources.some(s=>s.id===f.id)).map(f=>f.id)))
  const [style,chooseStyle]=useState<PortraitStyle>(current?.style??'comic')
  const [direction,describe]=useState('')
  const [preview,setPreview]=useState<CharacterArt>()
  const [renderedPrompt,rememberPrompt]=useState('')
  const [error,fail]=useState('')
  const [busy,work]=useState<'drawing'|'saving'>()
  const [remove,askRemove]=useState(false)
  const [useInJournal,allow]=useState(current?.forJournal??false)
  const displayed=preview??current
  const outdated=!!displayed&&!usableCharacter(displayed,memories,base)
  const plan=portraitPlan(profile,selected,style,direction,contact.name)
  const settingsChanged=preview?plan.prompt!==renderedPrompt:!!displayed&&(style!==displayed.style||!!direction.trim()||
    plan.sources.map(s=>s.id).join('|')!==displayed.sources.map(s=>s.id).join('|'))
  useEffect(()=>{
    dialog.current?.showModal()
    return ()=>controller.current?.abort()
  },[])
  function toggle(id:string){
    choose(prev=>{
      const next=new Set(prev)
      if(!next.delete(id))next.add(id)
      return next
    })
  }
  async function draw(){
    if(busy||controller.current)return
    const task=new AbortController()
    controller.current=task
    work('drawing');fail('')
    try {
      const latest=await loadPortrait(contact.id,demo,messages)
      const fresh=portraitPlan(portraitProfile(latest,base,contact.name),selected,style,direction,contact.name)
      if(JSON.stringify(plan)!==JSON.stringify(fresh))throw Error('人物资料已经更新，请重新打开确认。')
      task.signal.throwIfAborted()
      const art=await generateCharacterArt(contact.id,demo,plan,task.signal)
      task.signal.throwIfAborted()
      setPreview(art)
      rememberPrompt(plan.prompt)
      allow(false)
    } catch(e) {fail(task.signal.aborted?'已停止等待，服务商仍可能计费。':message(e))}
    finally{controller.current=undefined;work(undefined)}
  }
  async function save(deleting=false){
    if(busy)return
    work('saving');fail('')
    try {
      let next=deleting?undefined:displayed
      if(next){
        if(useInJournal){
          const latest=await loadPortrait(contact.id,demo,messages)
          if(!usableCharacter(next,latest,base))throw Error('角色资料已变化，请重新生成后再设为参考。')
        }
        next={...next,forJournal:useInJournal}
      }
      await saveCharacterArt(contact.id,demo,next,current?.id)
      close()
    }catch(e){work(undefined);fail(message(e))}
  }
  const art=displayed?.image??contact.portrait
  const canSave=!!preview||!!current&&current.forJournal!==useInJournal
  return <dialog className="ca-dialog" ref={dialog} aria-labelledby={heading}
    onCancel={e=>{if(busy)e.preventDefault()}} onClose={close}>
    <header>
      <h2 id={heading}>{contact.name}的漫画形象</h2>
      <button className="ca-icon" type="button" aria-label="关闭漫画设置" onClick={close} disabled={!!busy}><X size={19}/></button>
    </header>
    <div className="ca-body">
      <div className="ca-example">
        <div className="ca-preview" aria-busy={busy==='drawing'}>
          {art?<img src={art} alt={preview?'新漫画预览':'原有漫画形象'}/>:<><Palette size={42}/><span>生成后在这里预览</span></>}
          {busy==='drawing'&&<div className="ca-loading" role="status"><RefreshCw size={20}/>漫画绘制中…</div>}
        </div>
        {preview?<div className="ca-temporary">新预览，尚未保存
          <button type="button" disabled={!!busy} onClick={()=>{setPreview(undefined);allow(current?.forJournal??false)}}>{current?'返回原图':'放弃预览'}</button>
        </div>:<small>{current?portraitStyles[current.style]+' · 已保存到本机':'漫画为艺术想象，微信头像保持不变。'}</small>}
        {!!displayed&&<>
          <label className="ca-check ca-reference"><input type="checkbox" checked={useInJournal}
            disabled={!!busy||(outdated&&!useInJournal)} onChange={e=>allow(e.target.checked)}/>设为回忆册角色参考</label>
          <small>{outdated?'资料已变更，当前形象已暂停用于新插画。':(displayed.from?'从 '+displayed.from+' 起的故事可用。':'')+
            '勾选后，新插画会将漫画发给配置的生图服务。已有书稿不变。'}</small>
        </>}
      </div>
      <div className="ca-fields">
        <fieldset disabled={!!busy}>
          <legend>画风</legend>
          <div className="ca-styles">
            {(Object.keys(portraitStyles) as PortraitStyle[]).map(key=>
              <button key={key} type="button" aria-pressed={style===key} onClick={()=>chooseStyle(key)}>{portraitStyles[key]}</button>)}
          </div>
          <div className="ca-label">人物资料 <span>性别{profile.gender} · 选中 {plan.sources.length} 条</span></div>
          {profile.features.length?<div className="ca-features">{profile.features.map(f=>
            <label key={f.id} className="ca-check"><input type="checkbox" checked={selected.has(f.id)} onChange={()=>toggle(f.id)}/>
              <span>{f.label}</span></label>)}</div>:
            <p className="ca-help">暂时没有可以用于生图的外貌或兴趣。可补充画面细节，或按现有资料创作想象形象。</p>}
          <label className="ca-label">补充画面细节
            <textarea rows={2} value={direction} maxLength={240} onChange={e=>describe(e.target.value)}
              placeholder="例如，深蓝卫衣、圆框眼镜，肩上趴着橘猫"/>
          </label>
          <details className="ca-prompt"><summary>查看将发送的提示词</summary><p>{plan.prompt}</p></details>
        </fieldset>
        <p className="ca-help">绘制会向已配置的生图服务提交以上提示词，可能产生费用。不会附上头像或整段聊天。</p>
        {busy==='drawing'?<button type="button" className="button ca-draw" onClick={()=>controller.current?.abort()}>停止等待</button>:
          <button className="button accent-button ca-draw" disabled={!!busy} type="button" onClick={()=>void draw()}>
            <Sparkles size={16}/>{art?'换一张':'生成漫画'}</button>}
        {settingsChanged&&displayed&&<small>画面设置在下次绘制时生效。保存只保留当前预览和参考选项。</small>}
      </div>
    </div>
    {error&&<p className="ca-error" role="alert">{error}</p>}
    <footer>
      {remove?<><span>移除本机漫画？已有书稿会保留。</span>
        <button type="button" className="button" disabled={!!busy} onClick={()=>askRemove(false)}>取消</button>
        <button type="button" className="button accent-button" disabled={!!busy} onClick={()=>void save(true)}>确认移除</button></>:
        <>{current&&<button type="button" className="ca-delete" disabled={!!busy} onClick={()=>askRemove(true)}><Trash2 size={15}/>移除漫画</button>}
          <button type="button" className="button" disabled={!!busy} onClick={close}>取消</button>
          <button type="button" className="button accent-button" disabled={!!busy||!canSave||(outdated&&useInJournal)}
            onClick={()=>void save()}><Check size={16}/>{preview?'保存这张':'保存设置'}</button></>}
    </footer>
  </dialog>
}

export function CharacterStudio(props:Props) {
  const {contact,current,demo,compact,memories,base,messages,title}=props
  const [session,open]=useState<{memories:PortraitMemory[];current?:CharacterArt}>()
  const [busy,setBusy]=useState(false)
  const [error,fail]=useState('')
  const [failedImage,setFailedImage]=useState('')
  const [validation,setValidation]=useState<{artId:string;available:boolean}>()
  useEffect(()=>{
    if(memories||!current?.forJournal)return
    let version=0
    const refresh=()=>{
      const ticket=++version
      void loadPortrait(contact.id,demo,messages).then(data=>{
        if(ticket===version)setValidation({artId:current.id,available:usableCharacter(current,data,base)})
      }).catch(()=>{if(ticket===version)setValidation({artId:current.id,available:false})})
    }
    refresh()
    const owner=portraitKey(contact.id,demo)
    let timer:ReturnType<typeof setTimeout>|undefined
    const unwatch=watchBooks(key=>{
      if(key!==owner)return
      clearTimeout(timer)
      timer=setTimeout(refresh,200)
    })
    return ()=>{version++;clearTimeout(timer);unwatch()}
  },[base,contact.id,current,demo,memories,messages])
  const art=current?.image??contact.portrait
  const available=art&&failedImage!==art
  const active=current&&(memories?usableCharacter(current,memories,base):validation?.artId===current.id?validation.available:undefined)
  const caption=current?.forJournal?
    active===undefined?'正在检查角色资料…':active?'已设为角色参考':'参考已暂停':
    current?'已保存到人物画像':'在人物画像与关系网之间共用'
  async function edit(){
    if(busy)return
    fail('');setBusy(true)
    try {
      const [memories,latest]=await Promise.all([loadPortrait(contact.id,demo,messages),loadCharacterArt(contact.id,demo)])
      open({memories,current:latest})
    } catch(e){fail(message(e))} finally{setBusy(false)}
  }
  return <section className={'ca-studio '+(compact?'ca-sidebar':'ca-profile')} aria-label="AI 画像">
    {!compact&&<button type="button" className="ca-thumb" onClick={()=>void edit()} disabled={busy} aria-label="查看漫画形象">
      {available?<img src={art} alt="" onError={()=>setFailedImage(art)}/>:<ImagePlus size={25}/>}
    </button>}
    <div className="ca-name"><h3>{title??(compact?'AI 画像':'漫画形象')}</h3>
      {(!compact||current?.forJournal)&&<small>{caption}</small>}
    </div>
    <button className={compact?'ca-link':'button'} type="button" disabled={busy} onClick={()=>void edit()}>
      {!compact&&<Palette size={15}/>}{busy?'读取中…':current?'管理形象':'生成漫画'}{compact&&<ChevronRight size={14}/>}</button>
    {compact&&<button type="button" className="ca-portrait" onClick={()=>void edit()} disabled={busy} aria-label="查看漫画形象">
      {available?<img src={art} alt={contact.name+'的漫画画像'} onError={()=>setFailedImage(art)}/>:
        <><ImagePlus size={20}/>用人物记忆绘制</>}
    </button>}
    {error&&<p className="ca-error" role="alert">{error}</p>}
    {session&&<StudioDialog {...props} {...session} close={()=>open(undefined)}/>}
  </section>
}
