import { useEffect, useRef, useState } from 'react'
import { ImagePlus, LoaderCircle, Undo2, X } from 'lucide-react'
import { setWorkflowStep, startWorkflow } from '../../domain/workflowLog'
import { estimateIllustrations } from '../../domain/journalEstimate'
import { formatWorkEstimate } from '../../domain/workEstimate'
import { visualStepLabels } from '../../domain/storyVisualJobs'
import type { ArtVersion, Illustration, JournalSection, StoryVisual } from './draft'
import type { ArtTarget } from './pageArt'
import { prepareImage } from './JournalDesign'
import { SceneCrop } from './SceneCrop'
import { readStoryVisual } from './storyVisualStorage'
import { runStoryVisual, skipVisualSteps } from './storyVisualWorkflow'

type Props={
  target:ArtTarget; layer?:Illustration; storageKey:string; contactId:string; bookTitle:string
  getBackground:()=>Promise<{visual:(scene:JournalSection)=>string;reference:(scene:JournalSection)=>string|undefined}>
  close:()=>void; apply:(update:Parameters<typeof import('./pageArt').applyArtwork>[2])=>Promise<void>
  editing:boolean;imageReady:boolean;modelReady:boolean
}
export default function PageArtDialog({target,layer,storageKey,contactId,bookTitle,getBackground,close,apply,editing,imageReady,modelReady}:Props){
  const dialog=useRef<HTMLDialogElement>(null)
  const request=useRef<AbortController|null>(null)
  const original=layer?.visual
  const [visual,setVisual]=useState(original)
  const [mode,setMode]=useState<'edit'|'generate'>(original?'edit':'generate')
  const [direction,setDirection]=useState('')
  const [error,setError]=useState('')
  const [progress,setProgress]=useState('')
  const [saving,setSaving]=useState(false)
  const [crop,setCrop]=useState(layer?.artCrop)
  const [layout,setLayout]=useState(layer?.artLayout??'auto')
  const [version,setVersion]=useState<ArtVersion>()
  const [reference,setReference]=useState(true)
  const [available,setAvailable]=useState<boolean>()
  const [remove,setRemove]=useState(false)
  const current={...target.scene,id:target.layerId,visual,artCrop:crop}
  const busy=!!progress||saving
  const editingImage=mode==='edit'&&!!original
  const estimate=estimateIllustrations(1,1,[target.scene],editingImage)
  const runAllowed=imageReady&&(editingImage?!!direction.trim():modelReady&&target.scene.entries.some(e=>e.text.trim()))
  useEffect(()=>{
    const el=dialog.current!
    el.showModal()
    let active=true
    void getBackground().then(bg=>{if(active)setAvailable(!!bg.reference(target.scene))}).catch(()=>{if(active)setAvailable(false)})
    return ()=>{active=false;request.current?.abort();el.close()}
  },[])
  function preview(next:StoryVisual|undefined,prior?:ArtVersion){
    setVisual(next);setVersion(prior);setRemove(false)
    setCrop(prior?prior.artCrop:layer?.artCrop)
    setLayout((prior?prior.artLayout:layer?.artLayout)??'auto')
    setError('')
  }
  async function previous(v:ArtVersion){
    setProgress('正在读取历史版本…')
    try{
      const found=v.visual??await readStoryVisual(storageKey,v.assetId)
      if(!found)throw Error('本机找不到这个历史版本。')
      preview(found,v)
    }catch(e){setError(e instanceof Error?e.message:'读取失败。')}
    finally{setProgress('')}
  }
  async function local(file:File){
    setProgress('正在处理本地图片…')
    try{preview({kind:'object',objectPlacement:'inline',artwork:await prepareImage(file)});setCrop(undefined)}
    catch{setError('图片无法读取，请换用 PNG、JPEG 或 WebP。')}
    finally{setProgress('')}
  }
  async function generate(){
    if(busy||!runAllowed)return
    const controller=new AbortController()
    request.current=controller
    setProgress('正在读取本页人物背景…');setError('')
    const id=startWorkflow({contactId,bookTitle,chapterTitle:'第 '+target.page+' 页 · '+target.scene.title,estimate})
    let prepared=false
    try{
      const background=await getBackground()
      controller.signal.throwIfAborted()
      const ref=reference&&available?background.reference(target.scene):undefined
      setWorkflowStep(id,'analysis','done',editingImage?'仅修改所选的原图。':'使用这一页选中故事的正文。'+(ref?'附好友角色参考。':''))
      prepared=true
      const next=await runStoryVisual(target.scene,{
        id,signal:controller.signal,direction,characterContext:background.visual(target.scene),reference:ref,
        original:editingImage?original:undefined,onStep:step=>setProgress(visualStepLabels[step]+'…'),
      })
      controller.signal.throwIfAborted()
      if(next){preview(next);if(!editingImage)setCrop(undefined)}
      else setError('本页暂时缺少画面线索，请补充希望画出的场景。')
    }catch(e){
      if(!controller.signal.aborted){
        const message=e instanceof Error?e.message:'无法完成改图。'
        setError(message)
        if(!prepared){setWorkflowStep(id,'analysis','failed',message);skipVisualSteps(id,'读取背景失败。')}
      }
    }finally{if(request.current===controller){request.current=null;setProgress('')}}
  }
  async function save(){
    if(busy||(!visual&&!remove))return
    setSaving(true);setError('')
    try{
      await apply(remove?{remove:true}:{visual:visual!,artLayout:layout,artCrop:crop,restore:version,
        resetPosition:!version&&(layout!==layer?.artLayout&&!!layer?.artLayout||layout!=='auto'&&!layer?.artLayout||!original)})
    }catch(e){setError(e instanceof Error?e.message:'无法保存，请检查本机存储。');setSaving(false)}
  }
  return <dialog ref={dialog} aria-label="本页插画" className="wj-action wj-page-art"
    onCancel={e=>{e.preventDefault();if(!saving)close()}}>
    <header><div><small>第 {target.page} 页　/　本页插画</small><h2>{target.scene.title}</h2></div>
      <button type="button" className="wj-icon" disabled={saving} onClick={close} aria-label="关闭插画编辑"><X size={20}/></button></header>
    <div className="wj-art-body"><div className="wj-art-left">
      <div className={'wj-art-compare'+(visual&&original&&visual!==original?' is-pair':'')}>
        {original&&visual!==original&&<figure><img src={original.artwork} alt="修改前"/><figcaption>原图</figcaption></figure>}
        {visual?<figure><img src={visual.artwork} alt="本页插画预览"/><figcaption>{version?'历史版本':visual===original?'当前插画':'效果预览'}</figcaption></figure>:
          <div className="wj-art-empty"><ImagePlus size={36}/><span>为这一页画一个场景</span></div>}
      </div>
      <p className="wj-art-passage">{target.scene.entries.map(e=>e.text).join(' ')||'可以上传本地图片。'}</p>
      {visual&&<>
        <label className="wj-art-layout">图文位置<select value={layout} onChange={e=>setLayout(e.target.value as typeof layout)}>
          <option value="auto">自动排版</option><option value="left">靠左环绕</option><option value="right">靠右环绕</option><option value="wide">段间大图</option>
        </select></label>
        <details><summary>裁剪与缩放</summary><SceneCrop key={visual.artwork.slice(-60)} section={current} onChange={setCrop}/></details>
      </>}
    </div>
    <div className="wj-art-right">
      <div className="wj-segments" role="group" aria-label="绘图方式">
        {original&&<button type="button" disabled={busy} aria-pressed={mode==='edit'} onClick={()=>setMode('edit')}>修改原图</button>}
        <button type="button" disabled={busy} aria-pressed={mode==='generate'} onClick={()=>setMode('generate')}>{original?'重新画一张':'按本页内容生成'}</button>
      </div>
      <label>{editingImage?'想在原图上改什么？':'画面补充（可留空）'}
        <textarea value={direction} disabled={busy} rows={4} maxLength={240} onChange={e=>setDirection(e.target.value)}
          placeholder={editingImage?'例如，把背景改成夜晚的宿舍，保留两个人的姿势和衣服。':'例如，夜市里亮着一盏暖灯，招牌上写着「程序员炒饭」。'}/>
      </label>
      {available&&<label className="wj-ref"><input type="checkbox" disabled={busy} checked={reference} onChange={e=>setReference(e.target.checked)}/>沿用好友的漫画形象</label>}
      <p>{editingImage?'将原图、修改要求和已允许的人物背景发给生图服务。需要支持原图编辑的接口。':'将本页故事和人物背景交给已配置的模型。'}{available&&reference?'会附上所选漫画参考图。':''}生成可能产生费用。</p>
      <p className="wj-estimate">{formatWorkEstimate(estimate)}{editingImage?'（直接改图，不调用文本模型）':''}</p>
      {!imageReady?<p>请在设置中配置生图服务。</p>:!editingImage&&!modelReady&&<p>生成新场景需要配置文本模型。</p>}
      <button type="button" className="button accent-button" onClick={()=>void generate()} disabled={busy||!runAllowed}>
        {progress?<><LoaderCircle size={15}/>{progress}</>:editingImage?'生成修改预览':'生成插画预览'}</button>
      <div className="wj-art-files">
        <label className="button">替换本地图<input hidden disabled={busy} type="file" accept="image/png,image/jpeg,image/webp" onChange={e=>{
          const file=e.target.files?.[0];if(file)void local(file);e.target.value=''
        }}/></label>
        {original&&<button className="button" type="button" disabled={busy} onClick={()=>{setRemove(!remove);setError('')}}>{remove?'保留图片':'移除插画'}</button>}
      </div>
      {!!layer?.history?.length&&<details><summary>历史版本 · {layer.history.length}</summary>
        {layer.history.map((item,i)=><button className="wj-history" key={item.assetId} type="button" disabled={busy} onClick={()=>void previous(item)}>
          <Undo2 size={14}/>{i?'历史版本 '+(layer.history!.length-i):'上一版'}　{new Date(item.savedAt).toLocaleString('zh-CN')}</button>)}</details>}
      {error&&<p role="alert">{error}</p>}
    </div></div>
    <footer><div><small>{remove?'移除后仍可以从历史版本恢复。':editing?'应用到编辑中的书稿，点「保存」后生效。':'只更新选中的插画，原图保留在历史版本中。'}</small></div>
      {visual!==original&&!remove&&<button type="button" disabled={busy} className="button" onClick={()=>preview(original)}>放弃预览</button>}
      <button type="button" className="button" disabled={saving} onClick={close}>{progress?'停止并关闭':'取消'}</button>
      <button type="button" className="button accent-button" disabled={busy||(!visual&&!remove)} onClick={()=>void save()}>{remove?'确认移除':version?'恢复这一版':'应用到本页'}</button></footer>
  </dialog>
}
