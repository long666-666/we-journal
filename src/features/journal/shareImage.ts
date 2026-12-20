export type JournalImageRatio = '3:4' | '9:16'

// SVG images cannot fetch external resources. Embed only the paper's own assets,
// keeping the page and its text entirely in the browser.
async function inlineAsset(source: string) {
  if (source.startsWith('data:')) return source
  const url = new URL(source, document.baseURI)
  if (url.origin !== location.origin) throw new Error('请先将外部配图保存到本地再导出。')
  const response = await fetch(url)
  if (!response.ok) throw new Error('未能读取手帐素材，请刷新后重试。')
  const blob = await response.blob()
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })
}

async function paperStyles(cover: boolean) {
  const rules: string[] = []
  for (const sheet of document.styleSheets) {
    if (sheet.disabled || (sheet.href && new URL(sheet.href).origin !== location.origin)) continue
    for (const rule of sheet.cssRules) {
      const css = rule.cssText
      if (!css.includes('journal') && !(rule instanceof CSSFontFaceRule)) continue
      if (!cover && rule instanceof CSSStyleRule && rule.selectorText.startsWith('.journal-cover__')) continue
      rules.push(css)
    }
  }
  let css = rules.join('\n')
  const urls = new Set(Array.from(css.matchAll(/url\(["']?([^"')]+)["']?\)/g), match => match[1]))
  for (const url of urls) {
    if (!url.startsWith('data:') && !url.startsWith('#')) css = css.replaceAll(url, await inlineAsset(url))
  }
  return css
}

async function renderPage(element: HTMLElement, ratio: JournalImageRatio) {
  const width = 1080
  const tall = ratio === '9:16'
  const height = tall ? 1920 : 1440
  const paper = element.cloneNode(true) as HTMLElement
  paper.classList.remove('journal-paper--editing')
  paper.querySelectorAll('.journal-sources, .journal-paper-selection, .journal-entries__meta button, [data-share-hide]')
    .forEach(node => node.remove())
  const styles = await paperStyles(paper.classList.contains('journal-paper--cover'))
  await Promise.all(Array.from(paper.querySelectorAll('img'), async image => {
    image.src = await inlineAsset(image.src)
    image.removeAttribute('srcset')
    image.loading = 'eager'
    await image.decode()
  }))

  // Let the browser typeset the clone at export resolution, including container
  // units, masks and pseudo-elements. The live reader never has to be resized.
  const frame = document.createElement('div')
  frame.className = 'journey-journal'
  frame.lang = 'zh-CN'
  const style = document.createElement('style')
  style.textContent = `
    *, *::before, *::after { box-sizing: border-box }
    ${styles}
    .journey-journal {
      width: ${width}px; height: ${height}px; display: grid; place-items: center; overflow: hidden;
      font-synthesis: none; text-rendering: optimizeLegibility;
      background: linear-gradient(90deg, #8e706116 2px, transparent 2px) 0 0 / 44px 44px,
        linear-gradient(#8e706116 2px, transparent 2px) 0 0 / 44px 44px, #eadfcd;
    }
    .journey-journal > .journal-paper {
      width: ${tall ? 990 : width}px; height: ${tall ? 1320 : height}px;
      border: 0; border-radius: 0; overflow: hidden;
      box-shadow: ${tall ? '0 16px 42px #56382238, 0 3px 6px #56382226' : 'none'};
    }
  `
  frame.append(style, paper)
  const markup = new XMLSerializer().serializeToString(frame)
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <foreignObject width="100%" height="100%">${markup}</foreignObject>
  </svg>`
  const image = new Image()
  image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
  await image.decode()
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) throw new Error('无法创建导出画布。')
  context.drawImage(image, 0, 0)
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('无法生成 PNG 图片。')), 'image/png')
  })
}

export async function exportJournalPage(element: HTMLElement, filename: string, ratio: JournalImageRatio = '3:4') {
  const blob = await renderPage(element, ratio)
  const href = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = href
  link.download = filename.replace(/[<>:"/\\|?*]/g, '_').replace(/\.png$/i, '') + '.png'
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(href), 30_000)
}
