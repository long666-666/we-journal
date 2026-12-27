import { annualView } from '../../domain/annualReport'
import type { Archive } from '../../domain/types'

self.onmessage = ({ data }: MessageEvent<{ archive: Archive; year: string }>) => {
  self.postMessage(annualView(data.archive, data.year))
}
