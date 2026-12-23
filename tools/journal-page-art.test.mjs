import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createServer } from 'vite'

const vite = await createServer({configFile:false,server:{middlewareMode:true,hmr:false,watch:null},
  optimizeDeps:{noDiscovery:true}})
after(()=>vite.close())
const load = name => vite.ssrLoadModule('/src/features/journal/' + name + '.ts')
const {paginateDraft, PAPER_METRICS} = await load('layout')
const {chapterArtId,isJournalDraft} = await load('draft')
const {applyArtwork,getIllustration,pageTarget,illustrations,hydrateArt,storedKeys} = await load('pageArt')
const {withoutStoredArtwork} = await load('storyVisualStorage')
globalThis.document = {createElement:()=>({getContext:()=>null})}
const visual = suffix => ({kind:'object',scene:true,objectPlacement:'inline',artwork:'data:image/webp;base64,'+suffix})
const text = Array.from({length:95},(_,i)=>'第'+i+'次出门，想顺着海岸线走到灯塔，天又下起了雨。🌦️').join('')
const book = () => ({
  version:1,title:'海边',coverTitle:'旧车站',coverCaption:'春天',closingNote:'再去一次。',
  sections:[{id:'one',title:'海边的灯塔',note:'明年再来。',accent:'ticket',accentText:'下一站',accentAfter:0,
    entries:[{id:'paragraph',text,date:'2026-04-02',sourceIds:['a','b']}],visual:visual('YQ==')}],
})
const continued = draft => {
  const p=paginateDraft(draft)[1]
  return pageTarget(draft,p.sections[0],p.number)
}
const fullText = pages=>pages.flatMap(p=>p.items.filter(i=>i.kind==='entry').map(i=>i.fragment)).join('')

test('a continuation uses only its visible text and keeps the original artwork and story ending',()=>{
  const legacy=book()
  assert.ok(isJournalDraft(legacy))
  const target=continued(legacy)
  assert.ok(target.anchor.offset>0)
  assert.equal(target.scene.entries[0].text,paginateDraft(legacy)[1].items[0].fragment)
  const next=applyArtwork(legacy,target,{visual:visual('Yg==')})
  const pages=paginateDraft(next)
  assert.deepEqual(pages.filter(p=>p.visual).map(p=>p.artId),['one',target.layerId])
  assert.equal(fullText(pages),text)
  assert.equal(pages.filter(p=>p.note).length,1)
  assert.equal(pages.at(-1).note,'明年再来。')
  assert.equal(pages.at(-1).closingNote,'再去一次。')
  assert.equal(pages.flatMap(p=>p.items).filter(i=>i.kind==='accent').length,1)
  assert.ok(pages.every(p=>p.used<=PAPER_METRICS.bodyHeight))
  assert.deepEqual(pages[1].sourceIds,['a','b'])
  assert.equal(legacy.sections[0].pageArt,undefined)
  assert.deepEqual(next.sections[0].visual,legacy.sections[0].visual)
  assert.ok(isJournalDraft(next))
})

test('continuation follows the selected excerpt when an earlier part of the story changes',()=>{
  const original=book(), target=continued(original)
  const next=applyArtwork(original,target,{visual:visual('Yg==')})
  const prefix='天晴了。'.repeat(145)
  next.sections[0].entries[0].text=prefix+text
  const pages=paginateDraft(next)
  const part=pages.find(p=>p.artId===target.layerId)
  assert.ok(part.number>target.page)
  assert.ok(part.items[0].fragment.startsWith(target.anchor.anchor))
  assert.equal(fullText(pages),prefix+text)
  assert.equal(pageTarget(next,part.sections[0],part.number).layerId,target.layerId)
})

test('remove and restore preserve crop, placement and version keys, keeping image bytes out of localStorage',()=>{
  const original=book(), target=continued(original)
  const artCrop={x:.1,y:.1,width:.7,height:.8}
  const first=applyArtwork(original,target,{visual:visual('Yg=='),artLayout:'left',artCrop})
  const key=chapterArtId(target.layerId)
  first.placements[key]={x:1,y:2,scale:1.1}
  const changed=applyArtwork(first,target,{visual:visual('Yw=='),resetPosition:true})
  const removed=applyArtwork(changed,target,{remove:true})
  const history=getIllustration(removed,target).history
  assert.equal(history.length,2)
  assert.equal(getIllustration(removed,target).visual,undefined)
  const restored=applyArtwork(removed,target,{restore:history[1],...history[1]})
  const layer=getIllustration(restored,target)
  assert.deepEqual(layer.visual,visual('Yg=='))
  assert.deepEqual(layer.artCrop,artCrop)
  assert.deepEqual(restored.placements[key],{x:1,y:2,scale:1.1,hidden:false})
  assert.equal(layer.history.length,1)
  assert.equal(storedKeys(restored).size,2)
  // The first chapter is an older inline book, the continuation is persisted in IndexedDB.
  const serialized=JSON.stringify(withoutStoredArtwork(restored,new Set(illustrations(restored).filter(a=>a.visualStored).map(a=>a.id))))
  assert.ok(!serialized.includes('Yg==')&&!serialized.includes('Yw=='))
  assert.ok(serialized.includes('YQ=='))
  const current=JSON.parse(serialized)
  assert.ok(isJournalDraft(current))
  assert.deepEqual(getIllustration(hydrateArt(current,{[layer.assetId]:layer.visual}),target).visual,layer.visual)
  assert.equal(changed.sections[0].visual.artwork,original.sections[0].visual.artwork)
})

test('deleting the opening picture marks only this story text-only and keeps the previous version available',()=>{
  const original=book()
  const target=pageTarget(original,paginateDraft(original)[0].sections[0],2)
  const updated=applyArtwork(original,target,{remove:true})
  assert.equal(updated.sections[0].textOnly,true)
  assert.equal(updated.sections[0].history[0].visual.artwork,original.sections[0].visual.artwork)
  const restored=applyArtwork(updated,target,{visual:original.sections[0].visual})
  assert.equal(restored.sections[0].textOnly,false)
  assert.equal(fullText(paginateDraft(restored)),text)
})
