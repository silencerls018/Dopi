import type { GenerationNodeResult } from '../model/generationCanvasTypes'

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : undefined
}

/** Recover the specific legacy health-check defect that collapsed an Apimart
 * image batch onto its first URL. Match the stored task and canonical result
 * index; never choose an arbitrary image from a raw response or a thumbnail. */
export function findCollapsedImageBatchUrl(result: GenerationNodeResult): string | null {
  if (result.type !== 'image' || !result.taskId || !/^oxlyc-local:\/\/asset\/.+\.bin$/i.test(result.url || '')) return null
  const data = record(record(result.raw)?.data)
  if (data?.id !== result.taskId || data.status !== 'completed') return null
  const images = record(data.result)?.images
  if (!Array.isArray(images) || images.length !== 1) return null
  const urls = record(images[0])?.url
  if (!Array.isArray(urls) || urls.length < 2 || !urls.every((url): url is string => typeof url === 'string' && /^https?:\/\//i.test(url))) return null
  if (new Set(urls).size !== urls.length || result.providerUrl !== urls[0]) return null
  // normalizeCatalogTaskResult emits `${nodeId}-${taskId}-${index}`.
  const marker = `-${result.taskId}-`
  const offset = result.id.lastIndexOf(marker)
  if (offset < 1) return null
  const suffix = result.id.slice(offset + marker.length)
  if (!/^[1-9]\d*$/.test(suffix)) return null
  const expected = urls[Number(suffix)]
  if (!expected) return null
  // A remote thumbnail must corroborate the index. A local thumbnail may have
  // been localized independently; the task's ordered output list remains authoritative.
  if (result.thumbnailUrl && /^https?:\/\//i.test(result.thumbnailUrl) && result.thumbnailUrl !== expected) return null
  return expected
}
