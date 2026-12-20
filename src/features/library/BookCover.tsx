import type { Jacket } from '../journal/draft'

export function BookCover({ title, style, artwork }: { title: string; style: Jacket; artwork?: string }) {
  const size = Array.from(title).reduce((n, c) => n + (/^[\u0000-\u00ff]$/.test(c) ? .58 : 1), 0)
  const vertical = !artwork && style === 'flowers' && !/[a-z]{3}/i.test(title)
  const width = style === 'moon' && !artwork ? 57 : 80
  const lines = size <= (vertical ? 5 : width / 16) ? 1 : size <= 15 || vertical ? 2 : 3
  const font = vertical ? Math.min(lines === 1 ? 17 : 13, 68 / Math.ceil(size / lines)) :
    Math.min(lines === 1 ? 17 : lines === 2 ? 16 : 10.5, width / Math.ceil(size / lines))
  return <span className="shelf-cover" data-style={artwork ? 'custom' : style} aria-hidden="true">
    {artwork && <img draggable={false} src={artwork} alt=""/>}
    <span className="shelf-cover__name" data-vertical={vertical} style={{ fontSize: font + 'cqw' }}>{title}</span>
  </span>
}
