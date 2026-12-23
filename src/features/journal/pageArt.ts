import { chapterArtId, type ArtVersion, type Illustration, type JournalDraft, type JournalSection, type PageIllustration, type StoryVisual } from './draft'
import type { JournalPageSection } from './layout'

// IDs belong to a drawing, not the folio a particular font currently puts it on.
export const illustrations=(book:Pick<JournalDraft,'sections'>):Illustration[]=>book.sections.flatMap(s=>[s,...(s.pageArt??[])])
export const assetKey=(a:Illustration)=>a.assetId??a.id
export const storedKeys=(book:JournalDraft)=>new Set(illustrations(book).flatMap(a=>[
  ...(a.visualStored?[assetKey(a)]:[]),...(a.history??[]).map(h=>h.assetId),
]))

export function hydrateArt(book:JournalDraft,assets:Record<string,StoryVisual>):JournalDraft{
  const restore=<T extends Illustration>(a:T):T=>a.visualStored&&!a.visual&&assets[assetKey(a)]?{...a,visual:assets[assetKey(a)]}:a
  return {...book,sections:book.sections.map(s=>({...restore(s),pageArt:s.pageArt?.map(restore)}))}
}

export type ArtTarget={sectionId:string;layerId:string;page:number;anchor?:Pick<PageIllustration,'entryId'|'offset'|'anchor'>;scene:JournalSection}

export function pageTarget(book:JournalDraft,part:JournalPageSection,page:number):ArtTarget {
  const section=book.sections.find(s=>s.id===part.sectionId)!
  const entries=part.items.flatMap(item=>item.kind==='entry'?[{...item.entry,text:item.fragment}]:[])
  const first=part.items.find(item=>item.kind==='entry')
  const anchor=first&&part.continued?{entryId:first.entry.id,offset:first.offset,anchor:first.fragment.slice(0,30)}:undefined
  const layerId=part.artId??(anchor?crypto.randomUUID():section.id)
  return {sectionId:section.id,layerId,page,anchor,scene:{...section,
    entries:entries.length?entries:section.entries.slice(0,1),accentText:part.items.some(i=>i.kind==='accent')?section.accentText:''}}
}

export function getIllustration(book:JournalDraft,target:ArtTarget):Illustration|undefined{
  const section=book.sections.find(s=>s.id===target.sectionId)
  return target.layerId===target.sectionId?section:section?.pageArt?.find(a=>a.id===target.layerId)
}

type Update={visual:StoryVisual; artLayout?:Illustration['artLayout'];artCrop?:Illustration['artCrop'];restore?:ArtVersion;resetPosition?:boolean}|{remove:true}

export function applyArtwork(book:JournalDraft,target:ArtTarget,update:Update):JournalDraft {
  const {sectionId,layerId,anchor}=target
  const owner=book.sections.find(s=>s.id===sectionId)
  if(!owner)throw Error('原来的章节已经移除。')
  const current=getIllustration(book,target)
  const key=chapterArtId(layerId)
  const placements={...book.placements}
  const history=[...(current?.history??[])]
  if(current?.visual&&('remove' in update||update.visual.artwork!==current.visual.artwork)){
    history.unshift({assetId:current.visualStored?assetKey(current):crypto.randomUUID(),savedAt:Date.now(),visual:current.visual,
      artCrop:current.artCrop,artLayout:current.artLayout,placement:placements[key]})
  }
  let patch:Partial<Illustration>
  if('remove' in update){
    patch={visual:undefined,visualStored:undefined,assetId:undefined,artCrop:undefined,artLayout:undefined,history}
    delete placements[key]
  }else{
    const restored=update.restore
    patch={visual:update.visual,assetId:restored?.assetId??(current?.visual===update.visual?current.assetId:crypto.randomUUID()),
      visualStored:true,artLayout:update.artLayout,artCrop:update.artCrop,history:history.filter(h=>h.assetId!==restored?.assetId)}
    if(update.resetPosition||restored)delete placements[key]
    if(restored?.placement)placements[key]={...restored.placement,hidden:false}
    else if(placements[key]?.hidden)placements[key]={...placements[key],hidden:false}
  }
  return {...book,placements,sections:book.sections.map(s=>{
    if(s.id!==sectionId)return s
    if(s.id===layerId)return {...s,...patch,textOnly:'remove' in update,visualJobId:undefined}
    const layers=s.pageArt??[]
    if(current)return {...s,pageArt:layers.map(a=>a.id===layerId?{...a,...patch}:a)}
    if(!anchor||!s.entries.some(e=>e.id===anchor.entryId))throw Error('原来的段落已经移除，请重新选择。')
    return {...s,pageArt:[...layers,{id:layerId,...anchor,...patch}]}
  })}
}
