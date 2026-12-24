import { isImageResponse, isJournalArtwork, isJournalTheme } from '../../domain/journalTheme'
import { setWorkflowStep, updateWorkflow } from '../../domain/workflowLog'
import { recordWorkSample } from '../../domain/workEstimate'
import type { VisualChapterAsset } from '../../domain/storyVisualJobs'
import type { JournalSection, StoryVisual } from './draft'

const layouts = ['illustration-top', 'illustration-bottom', 'illustration-margin'] as const
type Crop = { x: number; y: number; width: number; height: number }
type Step = 'prompt' | 'image' | 'layout'
const visualSteps: Step[] = ['prompt', 'image', 'layout']

function imageLayout(value: unknown) {
  if (!isJournalTheme(value) || !('layout' in value) || !('illustration' in value)) return
  const layout = layouts.find(item => item === value.layout)
  const crop = value.illustration as Crop | null
  if (!layout || !crop || ![crop.x, crop.y, crop.width, crop.height].every(Number.isFinite) ||
    crop.x < 0 || crop.y < 0 || crop.width < .05 || crop.height < .05 ||
    crop.x + crop.width > 1.00001 || crop.y + crop.height > 1.00001) return
  const { name, paper, ink, accent, muted, headingStyle, motif, titleAlign, dateStyle } = value
  return { theme: { name, paper, ink, accent, muted, headingStyle, motif, titleAlign, dateStyle }, layout, crop }
}

async function post(path: string, body: object, signal: AbortSignal) {
  const response = await fetch(path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal,
  })
  const result = await response.json().catch(() => null)
  if (response.status === 404 || response.status === 405 || (response.ok && !result)) {
    throw new Error('当前预览没有加载视觉工作流接口。请重启预览后重试。')
  }
  if (!response.ok) throw new Error(typeof result?.error === 'string' ? result.error : '视觉工作流请求失败。')
  return result
}

function draw(source: HTMLImageElement, limit: number, crop = { x: 0, y: 0, width: 1, height: 1 }) {
  const sourceWidth = source.naturalWidth * crop.width
  const sourceHeight = source.naturalHeight * crop.height
  const scale = Math.min(1, limit / Math.max(sourceWidth, sourceHeight))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(sourceWidth * scale))
  canvas.height = Math.max(1, Math.round(sourceHeight * scale))
  const context = canvas.getContext('2d')
  if (!context) throw new Error('浏览器无法提取参考图中的插画。')
  context.drawImage(source, source.naturalWidth * crop.x, source.naturalHeight * crop.y,
    sourceWidth, sourceHeight, 0, 0, canvas.width, canvas.height)
  return canvas
}

async function decodeReference(image: unknown, signal: AbortSignal) {
  if (!isImageResponse(image)) throw new Error('生图服务未返回可读取的参考图。')
  const raster = new Image()
  raster.src = image
  await raster.decode()
  signal.throwIfAborted()
  return raster
}

function chapterArtwork(raster: HTMLImageElement, crop?: Crop) {
  // A wide illustration can occupy almost the full 1080px share image.
  // Keep fine pen strokes at native size unless the encoded image is large.
  let artwork = draw(raster, 1024, crop).toDataURL('image/webp', .88)
  if (artwork.length > 450_000) artwork = draw(raster, 800, crop).toDataURL('image/webp', .78)
  if (artwork.length > 450_000) artwork = draw(raster, 640, crop).toDataURL('image/webp', .72)
  if (!isJournalArtwork(artwork)) throw new Error('章节插画无法保存。')
  return artwork
}

function cropArtwork(raster: HTMLImageElement, decoded: NonNullable<ReturnType<typeof imageLayout>>) {
  return { theme: decoded.theme, layout: decoded.layout, artwork: chapterArtwork(raster, decoded.crop) }
}

function objectArtwork(raster: HTMLImageElement, objectPlacement: 'side' | 'inline', scene = false): StoryVisual {
  return { kind: 'object', objectPlacement, artwork: chapterArtwork(raster), scene }
}

export async function rebuildStoryVisual(asset: VisualChapterAsset, signal: AbortSignal): Promise<StoryVisual> {
  if (asset.kind === 'object') {
    if (asset.objectPlacement !== 'side' && asset.objectPlacement !== 'inline') throw new Error('物件位置无效。')
    return objectArtwork(await decodeReference(asset.image, signal), asset.objectPlacement, asset.scene)
  }
  const decoded = imageLayout(asset.layout)
  if (!decoded) throw new Error('视觉模型未返回有效的图文位置和插画裁切区域。')
  return cropArtwork(await decodeReference(asset.image, signal), decoded)
}

export function skipVisualSteps(id: string, reason: string) {
  for (const step of visualSteps) setWorkflowStep(id, step, 'skipped', reason)
}

export async function runStoryVisual(section: JournalSection, options: {
  id: string
  direction: string
  characterContext: string
  reference?: string
  original?:StoryVisual
  signal: AbortSignal
  onStep: (step: Step) => void
}): Promise<StoryVisual | undefined> {
  const { id, direction, signal, onStep } = options
  const startedAt=Date.now()
  let step: Step = 'prompt'
  let stopped = false

  function stop(status: 'failed' | 'skipped', message: string) {
    if (stopped) return
    stopped = true
    setWorkflowStep(id, step, status, message)
    for (const next of visualSteps.slice(visualSteps.indexOf(step) + 1)) {
      setWorkflowStep(id, next, 'skipped', '前一步尚未完成。')
    }
  }

  const cancel = () => stop('skipped', '这次运行已取消。')
  signal.addEventListener('abort', cancel, { once: true })

  try {
    signal.throwIfAborted()
    onStep(step)
    setWorkflowStep(id, step, 'running', options.original?'准备原图与修改要求。':'结合双方的历史背景，提炼这个故事的主场景。')
    const plan = options.original?{
      kind:'object',decision:'generate',summary:'在原图上修改，保留未指定的内容。',
      objectPlacement:options.original.kind==='object'?options.original.objectPlacement:'inline',
      prompt:['修改要求：'+direction.trim(),'尽量保持原图的构图、角色与比例。',options.characterContext].filter(Boolean).join('\n'),
    }:await post('/api/images/story-prompt', {
      title: section.title,
      purpose: 'journal-scene', characterContext: options.characterContext,
      paragraphs: section.entries.map(entry => entry.text.trim()).filter(Boolean).slice(0, 6).map(text => text.slice(0, 900)),
      ...(section.accentText ? { accentText: section.accentText } : {}),
      ...(direction.trim() ? { designDirection: direction.trim() } : {}),
      force: true,
    }, signal)
    signal.throwIfAborted()
    if (plan.kind === 'object' && plan.decision === 'skip') {
      stop('skipped', typeof plan.summary === 'string' ? plan.summary : '本章缺少可以确定的场景。')
      return
    }
    if (plan.kind !== 'object' || plan.decision !== 'generate' || typeof plan.prompt !== 'string' || !plan.prompt.trim() ||
      (plan.objectPlacement !== 'side' && plan.objectPlacement !== 'inline')) {
      throw new Error('模型未返回有效的场景插画提示词。')
    }
    setWorkflowStep(id, 'prompt', 'done', plan.summary, options.original ? direction.trim() : plan.prompt)

    step = 'image'
    onStep(step)
    setWorkflowStep(id, step, 'running', options.original?'正在基于原图修改。':'生成故事场景插画。')
    const reference=options.reference
    const prompt=plan.prompt+(reference?'\n人物参考图中是好友（other），不是叙述者。只有画面涉及好友时才使用其外观。':'')
    const generated = await post(options.original?'/api/images/edit':'/api/images/generate', {
      prompt,...(options.original?{image:options.original.artwork}:{size:'1024x1024',purpose:'journal-scene'}),
      ...(reference?{references:[reference]}:{}),
    },signal)
    const raster = await decodeReference(generated.image, signal)
    const visual = options.original?{...options.original,artwork:chapterArtwork(raster)}:objectArtwork(raster, plan.objectPlacement, true)
    let preview = draw(raster, 240).toDataURL('image/webp', .68)
    if (preview.length > 24_576) preview = draw(raster, 144).toDataURL('image/webp', .6)
    if (preview.length <= 24_576) updateWorkflow(id, { preview })
    setWorkflowStep(id, 'image', 'done', `场景插画尺寸 ${raster.naturalWidth} × ${raster.naturalHeight}。`)
    setWorkflowStep(id, 'layout', 'done', '已保留完整插画，内页在本机取景并按段落排版。')
    recordWorkSample('visual',Date.now()-startedAt)
    return visual
  } catch (error) {
    const message = signal.aborted ? '这次运行已取消。' : error instanceof Error && !(error instanceof TypeError)
      ? error.message : '本地视觉服务连接失败。'
    stop(signal.aborted ? 'skipped' : 'failed', message)
    throw new Error(message)
  } finally {
    signal.removeEventListener('abort', cancel)
  }
}
