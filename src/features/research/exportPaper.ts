/// <reference types="vite/client" />
import baseCSS from './paper.css?inline'
import layoutCSS from './study-layout.css?inline'
import themeCSS from './paper-themes.css?inline'

// HTML/print frames and SVG foreignObject images have isolated style trees.
// Supply the same local palettes and typography as the measured paper.
const paperCSS = [baseCSS, layoutCSS, themeCSS].join('\n')

// Only the rendered sharing copy is serialized. No archive, report JSON, source
// message identifiers, event listeners or application scripts travel with it.
function cleanPages(pages: HTMLElement, page?: number) {
  if (!pages.matches('.rp-pages.rp-sharing')) throw new Error('请先准备分享预览。')
  const root = pages.cloneNode(true) as HTMLElement
  if (page !== undefined) {
    const chosen = root.children[page]
    if (!chosen) throw new Error('该页已重新排版，请重新选择页码。')
    root.replaceChildren(chosen)
  }
  root.querySelectorAll('button, script, form, img, iframe, object, embed, [data-private]').forEach(node => node.remove())
  for (const node of root.querySelectorAll('*')) {
    for (const attr of node.getAttributeNames()) {
      if (/^(?:on|data-|id$|src|xlink:|action)/i.test(attr)) node.removeAttribute(attr)
    }
    if (node.hasAttribute('href') && !(node instanceof HTMLAnchorElement && /^https:\/\//i.test(node.href))) {
      node.removeAttribute('href')
    }
  }
  return root
}

export function paperHTML(pages: HTMLElement) {
  const clean = cleanPages(pages)
  const title = document.createElement('title')
  title.textContent = clean.querySelector('.rp-headline')?.textContent || 'Between Us'
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
    <meta name="referrer" content="no-referrer">${title.outerHTML}
    <style>${paperCSS}
      body{margin:0;background:#f2efe9;padding:clamp(0px,2vw,30px) 0}
      @page{size:A4 portrait;margin:0}
      @media print{html,body{width:100%;margin:0;padding:0;background:white}}
    </style></head><body>${clean.outerHTML}</body></html>`
}

function download(blob: Blob, filename: string) {
  const a = document.createElement('a')
  const url = URL.createObjectURL(blob)
  a.href = url
  a.download = filename
  a.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000)
}

export function savePaperHTML(pages: HTMLElement) {
  download(new Blob([paperHTML(pages)], { type: 'text/html;charset=utf-8' }), 'Between-Us.html')
}

// A separate print document also keeps private material and app chrome out of the PDF.
export async function printPaper(pages: HTMLElement) {
  const frame = document.createElement('iframe')
  frame.title = '打印分享版研究报告'
  frame.style.cssText = 'position:fixed;left:-1200px;top:0;width:825px;height:1150px;border:0'
  const loaded = new Promise<void>((resolve, reject) => {
    frame.onload = () => resolve()
    frame.onerror = () => reject(new Error('打印版加载失败。'))
  })
  frame.srcdoc = paperHTML(pages)
  document.body.append(frame)
  try {
    await loaded
    const view = frame.contentWindow
    if (!view) throw new Error('打印窗口未能打开。')
    await view.document.fonts.ready
    view.addEventListener('afterprint', () => frame.remove(), { once: true })
    window.setTimeout(() => frame.remove(), 180_000)
    view.print()
  } catch (error) {
    frame.remove()
    throw error
  }
}

export async function paperPNG(pages: HTMLElement, index: number) {
  const root = cleanPages(pages, index)
  const width = 1440
  const frame = document.createElement('div')
  frame.lang = 'zh-CN'
  const style = document.createElement('style')
  style.textContent = paperCSS + `
    .rp-pages{width:${width}px;max-width:none;margin:0}
    .rp-pages .rp-sheet{box-shadow:none;border:0;outline:0}
  `
  frame.append(style, root)
  // The measurement clone uses exactly the export container size, regardless
  // of the current phone/desktop layout. A long page can grow without clipping.
  const probe = document.createElement('div')
  probe.style.cssText = 'position:fixed;inset:0 auto auto 0;visibility:hidden;width:0;height:0;overflow:hidden'
  probe.append(frame)
  document.body.append(probe)
  let height: number
  try {
    await document.fonts.ready
    height = Math.ceil(root.getBoundingClientRect().height)
  } finally { probe.remove() }
  if (!height || height > 16000) throw new Error('此页过长，请改为导出 HTML 或打印。')
  const xml = new XMLSerializer().serializeToString(frame)
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><foreignObject width="100%" height="100%">${xml}</foreignObject></svg>`
  const image = new Image()
  image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
  await image.decode()
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) throw new Error('当前浏览器无法创建导出画布。')
  context.drawImage(image, 0, 0)
  return new Promise<Blob>((resolve, reject) => canvas.toBlob(blob =>
    blob ? resolve(blob) : reject(new Error('未能生成图片。')), 'image/png'))
}

export async function savePaperPNG(pages: HTMLElement, index: number) {
  download(await paperPNG(pages, index), 'Between-Us-' + String(index + 1).padStart(2, '0') + '.png')
}
