import { isImageResponse, isJournalArtwork, isJournalTheme } from '../../domain/journalTheme'
import { setWorkflowStep, updateWorkflow } from '../../domain/workflowLog'
import type { JournalSection } from './draft'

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

export function skipVisualSteps(id: string, reason: string) {
  for (const step of visualSteps) setWorkflowStep(id, step, 'skipped', reason)
}

export async function runStoryVisual(section: JournalSection, options: {
  id: string
  direction: string
  signal: AbortSignal
  onStep: (step: Step) => void
}) {
  const { id, direction, signal, onStep } = options
  let current: Step = 'prompt'
  const titles = { prompt: '按章节内容生成提示词', image: '生成本章版式参考图', layout: '识别纸页结构并提取独立插画' }

  function begin(step: Step) {
    signal.throwIfAborted()
    current = step
    setWorkflowStep(id, step, 'running', titles[step])
    onStep(step)
  }

  try {
    begin('prompt')
    const promptResult = await post('/api/images/story-prompt', {
      title: section.title,
      paragraphs: section.entries.map(entry => entry.text.trim()).filter(Boolean).slice(0, 6).map(text => text.slice(0, 900)),
      ...(section.accentText ? { accentText: section.accentText } : {}),
      ...(direction.trim() ? { designDirection: direction.trim() } : {}),
    }, signal)
    if (typeof promptResult.prompt !== 'string' || !promptResult.prompt.trim() || typeof promptResult.summary !== 'string') {
      throw new Error('模型未返回有效的本章生图提示词。')
    }
    setWorkflowStep(id, 'prompt', 'done', promptResult.summary, promptResult.prompt)

    begin('image')
    const generated = await post('/api/images/generate', { prompt: promptResult.prompt, size: '1024x1536' }, signal)
    if (!isImageResponse(generated.image)) throw new Error('生图服务未返回可读取的参考图。')
    const raster = new Image()
    raster.src = generated.image
    await raster.decode()
    signal.throwIfAborted()
    const reference = draw(raster, 1050).toDataURL('image/webp', .82)
    let preview = draw(raster, 240).toDataURL('image/webp', .68)
    if (preview.length > 24_576) preview = draw(raster, 144).toDataURL('image/webp', .6)
    if (preview.length <= 24_576) updateWorkflow(id, { preview })
    setWorkflowStep(id, 'image', 'done', `生图服务返回 ${raster.naturalWidth} × ${raster.naturalHeight} 的纸页参考图。`)

    begin('layout')
    const decoded = imageLayout(await post('/api/images/layout', { image: reference, mode: 'page' }, signal))
    if (!decoded) throw new Error('视觉模型未返回有效的图文位置和插画裁切区域。')
    let artwork = draw(raster, 740, decoded.crop).toDataURL('image/webp', .76)
    if (artwork.length > 210_000) artwork = draw(raster, 550, decoded.crop).toDataURL('image/webp', .67)
    if (!isJournalArtwork(artwork)) throw new Error('提取到的插画无法保存。')
    signal.throwIfAborted()
    const labels = { 'illustration-top': '图在正文上方', 'illustration-bottom': '图在正文下方', 'illustration-margin': '窄幅边栏插画' }
    setWorkflowStep(id, 'layout', 'done', `${decoded.theme.name} · ${labels[decoded.layout]} · 正文、日期和插画可独立编辑。`,
      `纸色 ${decoded.theme.paper}，文字 ${decoded.theme.ink}，裁切区域 ${[decoded.crop.x, decoded.crop.y, decoded.crop.width, decoded.crop.height].map(n => Math.round(n * 100) + '%').join(' / ')}`)
    return { theme: decoded.theme, layout: decoded.layout, artwork }
  } catch (error) {
    const message = signal.aborted ? '这次运行已取消。' : error instanceof Error && !(error instanceof TypeError)
      ? error.message : '本地视觉服务连接失败。'
    setWorkflowStep(id, current, signal.aborted ? 'skipped' : 'failed', message)
    for (const next of visualSteps.slice(visualSteps.indexOf(current) + 1)) setWorkflowStep(id, next, 'skipped', '前一步尚未完成。')
    throw new Error(message)
  }
}
