import { useEffect, useReducer } from 'react'
import { annualView, type AnnualView } from '../../domain/annualReport'
import type { Archive } from '../../domain/types'

const views = new WeakMap<Archive, Map<string, AnnualView>>()

/** The local worker receives the requested year only. Worker and fallback
 * produce identical statistics. Updating the archive invalidates its views. */
export function useAnnualReport(archive: Archive, year: string) {
  const [, refresh] = useReducer(n => n + 1, 0)
  const cached = views.get(archive)?.get(year)
  const background = archive.messages.length >= 8_000 && typeof Worker === 'function'
  useEffect(() => {
    if (!background || cached) return
    let worker: Worker | undefined
    let closed = false
    const finish = (view: AnnualView) => {
      if (closed) return
      closed = true
      worker?.terminate()
      const cache = views.get(archive) ?? new Map<string, AnnualView>()
      cache.set(year, view)
      views.set(archive, cache)
      refresh()
    }
    const fallback = () => { if (!closed) finish(annualView(archive, year)) }
    try {
      worker = new Worker(new URL('./annual.worker.ts', import.meta.url), { type: 'module' })
      worker.onmessage = event => finish(event.data)
      worker.onerror = fallback
      worker.onmessageerror = fallback
      worker.postMessage({ year, archive: {
        contacts: archive.contacts.map(({ id, name, kind }) => ({ id, name, kind })),
        messages: archive.messages.filter(m => m.at.startsWith(year + '-')),
      } })
    } catch { fallback() }
    return () => { closed = true; worker?.terminate() }
  }, [archive, year, background, cached])
  return cached ?? (background ? null : annualView(archive, year))
}
