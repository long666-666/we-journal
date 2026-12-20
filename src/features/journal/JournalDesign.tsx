import { useEffect, useRef, useState } from 'react'
import { isImageResponse, isJournalArtwork, isJournalTheme, readJournalThemes, sampleJournalTheme, saveJournalTheme, type JournalTheme } from '../../domain/journalTheme'
import type { JournalDraft } from './draft'
import './journal-design.css'

type Design = Pick<JournalDraft, 'theme' | 'artwork'>
const defaultPrompt = '原创林间手账的章扉插画，松鼠、松果和野花，柔和米色纸感，手绘水彩。只画插图，留出边缘，无字、无水印。'
const maxFileSize = 12_000_000

async function imageCanvas(source: string | Blob, limit: number) {
  const url = typeof source === 'string' ? source : URL.createObjectURL(source)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    const scale = Math.min(1, limit / Math.max(image.naturalWidth, image.naturalHeight))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
    const context = canvas.getContext('2d')
    if (!context) throw new Error('浏览器无法读取图片。')
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    return { canvas, context }
  } finally {
    if (typeof source !== 'string') URL.revokeObjectURL(url)
  }
}

export async function prepareImage(source: string | Blob) {
  if (typeof source !== 'string' &&
    (!['image/png', 'image/jpeg', 'image/webp'].includes(source.type) || source.size > maxFileSize)) {
    throw new Error('请选择 12 MB 以内的 PNG、JPEG 或 WebP 图片。')
  }
  const { canvas } = await imageCanvas(source, 960)
  const data = canvas.toDataURL('image/webp', .8)
  if (!isJournalArtwork(data)) throw new Error('图片过大或无法保存，请换一张 PNG、JPEG 或 WebP。')
  return data
}

function colorHex(rgb: number[]) {
  return '#' + rgb.map(value => Math.round(value).toString(16).padStart(2, '0')).join('')
}

async function localTheme(reference: string): Promise<JournalTheme> {
  const { canvas, context } = await imageCanvas(reference, 120)
  const values = context.getImageData(0, 0, canvas.width, canvas.height).data
  const bins = new Map<string, { rgb: number[]; count: number }>()
  for (let i = 0; i < values.length; i += 4) {
    if (values[i + 3] < 200) continue
    const rgb = [values[i], values[i + 1], values[i + 2]]
    const key = rgb.map(value => value >> 4).join(':')
    const bin = bins.get(key)
    if (!bin) bins.set(key, { rgb, count: 1 })
    else {
      bin.count++
      bin.rgb = bin.rgb.map((value, channel) => value + (rgb[channel] - value) / bin.count)
    }
  }
  const lightness = (rgb: number[]) => rgb[0] * .2126 + rgb[1] * .7152 + rgb[2] * .0722
  const colors = [...bins.values()].sort((a, b) => b.count - a.count).map(bin => bin.rgb)
  const paper = colors.find(rgb => lightness(rgb) >= 170)
  if (!paper) throw new Error('参考图里没有找到浅色纸面。可以换一张图片，或使用 AI 识别。')
  const saturation = (rgb: number[]) => Math.max(...rgb) - Math.min(...rgb)
  const ink = colors.find(rgb => lightness(rgb) >= 24 && lightness(rgb) < 99 && saturation(rgb) >= 18)
  const accent = colors.find(rgb => lightness(rgb) >= 70 && lightness(rgb) <= 142 && saturation(rgb) >= 25)
  return {
    ...sampleJournalTheme, name: '参考图配色', motif: 'plain',
    paper: colorHex(paper),
    ink: ink ? colorHex(ink) : '#252627',
    accent: accent ? colorHex(accent) : '#6a5d52',
    muted: colorHex(paper.map(value => Math.round(value * .88))),
  }
}

async function designRequest(path: string, data: object, signal: AbortSignal): Promise<unknown> {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
    signal,
  })
  const value = await response.json().catch(() => null)
  if (!response.ok) {
    if (response.status === 404 || response.status === 405) throw new Error('当前预览没有加载图片接口，请重启 wejourney。')
    throw new Error(typeof value?.error === 'string' ? value.error : '图片请求失败，请检查模型设置。')
  }
  return value
}

export default function JournalDesign({ theme, artwork, onChange }: Design & { onChange: (patch: Design) => void }) {
  const [themes, setThemes] = useState(readJournalThemes)
  const [reference, setReference] = useState('')
  const [prompt, setPrompt] = useState(defaultPrompt)
  const [busy, setBusy] = useState<'file' | 'generate' | 'vision' | 'local' | null>(null)
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean }>()
  const request = useRef<AbortController | null>(null)
  useEffect(() => () => request.current?.abort(), [])

  async function run(operation: NonNullable<typeof busy>, action: (signal: AbortSignal) => Promise<void>) {
    if (request.current) return
    const controller = new AbortController()
    request.current = controller
    setBusy(operation)
    setFeedback(undefined)
    try {
      await action(controller.signal)
    } catch (error) {
      if (!controller.signal.aborted) setFeedback({ text: error instanceof Error && !(error instanceof TypeError)
        ? error.message : '无法访问本地图片接口，请稍后重试。', error: true })
    } finally {
      if (request.current === controller) {
        request.current = null
        if (!controller.signal.aborted) setBusy(null)
      }
    }
  }

  function update(patch: Partial<JournalTheme>) {
    if (theme) onChange({ theme: { ...theme, ...patch } })
  }

  function upload(file?: File) {
    if (!file) return
    void run('file', async signal => {
      const image = await prepareImage(file)
      if (!signal.aborted) setReference(image)
    })
  }

  return <details className="journal-design">
    <summary>版式与插画</summary>
    <div className="journal-design__section">
      <label>应用模板<select value={theme && themes.some(item => item.name === theme.name) ? theme.name : ''}
        onChange={event => {
          const selected = themes.find(item => item.name === event.target.value)
          if (selected) onChange({ theme: selected })
        }}>
        <option value="">选择已保存的模板</option>
        {themes.map(item => <option key={item.name} value={item.name}>{item.name}</option>)}
      </select></label>
      <div className="journal-design__actions">
        <button type="button" onClick={() => onChange({ theme: sampleJournalTheme })}>试用林间手账</button>
        {theme && <button type="button" onClick={() => onChange({ theme: undefined })}>恢复默认纸色</button>}
      </div>
    </div>
    <div className="journal-design__section">
      <label>参考图片<input type="file" accept="image/png,image/jpeg,image/webp" disabled={busy !== null}
        onChange={event => { upload(event.target.files?.[0]); event.target.value = '' }} /></label>
      {reference && <img className="journal-design__reference" src={reference} alt="当前参考图片" />}
      <div className="journal-design__actions">
        <button type="button" disabled={!reference || busy !== null} onClick={() => void run('local', async signal => {
          const style = await localTheme(reference)
          if (!signal.aborted) {
            onChange({ theme: style })
            setFeedback({ text: '已提取配色并应用到可编辑纸页。' })
          }
        })}>本地提取配色</button>
        <button type="button" disabled={!reference || busy !== null} onClick={() => void run('vision', async signal => {
          const style = await designRequest('/api/images/layout', { image: reference }, signal)
          if (!isJournalTheme(style)) throw new Error('模型返回的版式格式无效，请重试。')
          if (!signal.aborted) {
            onChange({ theme: style })
            setFeedback({ text: '已重建为可编辑版式，可以调整后保存模板。' })
          }
        })}>{busy === 'vision' ? '正在识别…' : 'AI 识别版式'}</button>
      </div>
      <p>使用 AI 识别时，所选图片会发送给已配置的视觉模型。</p>
    </div>
    {theme && <div className="journal-design__section">
      <label>模板名称<input value={theme.name} maxLength={50} onChange={event => update({ name: event.target.value })} /></label>
      <div className="journal-design__colors">
        {([['paper', '纸张'], ['ink', '文字'], ['accent', '装饰'], ['muted', '浅底']] as const).map(([key, label]) =>
          <label key={key}>{label}<input type="color" value={theme[key]} onChange={event => update({ [key]: event.target.value })} /></label>)}
      </div>
      <div className="journal-design__options">
        <label>标题字体<select value={theme.headingStyle} onChange={event => update({ headingStyle: event.target.value as JournalTheme['headingStyle'] })}>
          <option value="serif">衬线</option><option value="sans">无衬线</option><option value="hand">手写</option>
        </select></label>
        <label>标题对齐<select value={theme.titleAlign} onChange={event => update({ titleAlign: event.target.value as JournalTheme['titleAlign'] })}>
          <option value="left">靠左</option><option value="center">居中</option>
        </select></label>
        <label>装饰样式<select value={theme.motif} onChange={event => update({ motif: event.target.value as JournalTheme['motif'] })}>
          <option value="postal">邮政</option><option value="botanical">植物</option><option value="stars">星星</option><option value="hearts">心形</option><option value="plain">简约</option>
        </select></label>
        <label>日期标签<select value={theme.dateStyle} onChange={event => update({ dateStyle: event.target.value as JournalTheme['dateStyle'] })}>
          <option value="tag">纸签</option><option value="plain">纯文字</option>
        </select></label>
      </div>
      <button type="button" disabled={!isJournalTheme(theme)} onClick={() => {
        try {
          const normalized = { ...theme, name: theme.name.trim() }
          setThemes(saveJournalTheme(normalized))
          onChange({ theme: normalized })
          setFeedback({ text: '已保存到模板库，可在其他回忆册使用。' })
        } catch { setFeedback({ text: '浏览器空间不足，未能保存模板。', error: true }) }
      }}>保存为模板</button>
    </div>}
    <div className="journal-design__section">
      <label>封面物件<textarea value={prompt} onChange={event => setPrompt(event.target.value)} rows={3} maxLength={1800}
        placeholder="例如：一张折过的赭红色车票，薄纸，斜着放，票面留白" /></label>
      <div className="journal-design__actions">
        <button type="button" disabled={!prompt.trim() || busy !== null} onClick={() => void run('generate', async signal => {
          const plan = await designRequest('/api/images/story-prompt', {
            title: '封面物件', purpose: 'journal-cover', paragraphs: [prompt.trim().slice(0, 900)], force: true,
          }, signal)
          if (!plan || typeof plan !== 'object' || !('prompt' in plan) || typeof plan.prompt !== 'string') {
            throw new Error('请描述一件具体物品，例如一张车票、一本笔记或一枚钥匙。')
          }
          const result = await designRequest('/api/images/generate', { prompt: plan.prompt, purpose: 'journal-cover' }, signal)
          const raw = result && typeof result === 'object' && 'image' in result ? result.image : null
          if (!isImageResponse(raw)) {
            throw new Error('模型没有返回可用的插画。')
          }
          const image = await prepareImage(raw)
          if (!signal.aborted) {
            setReference(image)
            onChange({ artwork: image })
            setFeedback({ text: '插画已放到章扉，可单独拖动、缩放或删除，也可用作参考图。' })
          }
        })}>{busy === 'generate' ? '正在生成…' : '生成章扉插画'}</button>
        {artwork && <button type="button" disabled={busy !== null} onClick={() => onChange({ artwork: undefined })}>移除插画</button>}
      </div>
      <p><a href="#settings">生图 API 与视觉模型设置</a></p>
    </div>
    {feedback && <p className="journal-design__feedback" role={feedback.error ? 'alert' : 'status'}>{feedback.text}</p>}
  </details>
}
