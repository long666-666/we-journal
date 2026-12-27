export type UnitSize = { height: number; startsSection: boolean }
export const unitGap = 19

/** Keep a heading attached to its first figure. Optimise the whole sequence so
 * a short last page can borrow a block instead of leaving half a sheet empty. */
export function paginate(units: UnitSize[], capacity: number) {
  const n = units.length
  const cost = Array<number>(n + 1).fill(Infinity)
  const next = Array<number>(n).fill(n)
  cost[n] = 0
  for (let i = n - 1; i >= 0; i--) {
    let used = 0
    for (let end = i + 1; end <= n; end++) {
      used += units[end - 1].height + (end > i + 1 ? unitGap : 0)
      // A single unusually tall block can flow onto another sheet in print.
      if (used > capacity && end > i + 1) break
      const free = Math.max(0, 1 - used / capacity)
      const split = end < n && !units[end].startsSection ? .048 : 0
      const score = 1 + free * free * 2 + split + cost[end]
      if (score < cost[i]) { cost[i] = score; next[i] = end }
    }
  }
  const pages: { start: number; end: number; gap: number }[] = []
  for (let i = 0; i < n; i = next[i]) {
    const end = next[i]
    const height = units.slice(i, end).reduce((sum, item) => sum + item.height, 0)
    const gap = end - i <= 1 ? 0 : Math.max(unitGap, Math.min(40, Math.floor((capacity - height) / (end - i - 1))))
    pages.push({ start: i, end, gap })
  }
  return pages
}
