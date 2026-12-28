import type { DramaAsset } from './model'
import { isProductionAsset } from './productionRules'

type SavedImage = { url?: string; mediaKey?: string; projectId?: string }
type Run = {
  status?: string
  pendingUrl?: string
  pendingUrls?: readonly string[]
  retrySameRun?: boolean
}
type ImageRecord = Run & {
  selected?: SavedImage
  provisional?: SavedImage
  history?: readonly SavedImage[]
  variantRuns?: readonly Run[]
}
export type MissingImageDocument = {
  library: { assets: readonly DramaAsset[] }
  generation?: Record<string, ImageRecord>
  generationBatches?: Record<string, { remaining: readonly string[] }>
}

// A card can have images without a final, even after the latest retry failed.
// References to another card and external inputs are not output images.
export function hasDramaCardImage(record?: ImageRecord, projectId?: string) {
  const usable = (image?: SavedImage) => !!image && (!projectId || image.projectId === projectId) &&
    !!(image.mediaKey || image.url)
  return usable(record?.selected) || usable(record?.provisional) ||
    (Array.isArray(record?.history) && record.history.some(usable))
}

function unfinished(run?: Run) {
  return run?.status === 'running' || run?.status === 'recoverable' || run?.retrySameRun ||
    !!run?.pendingUrl || !!run?.pendingUrls?.length
}

export function missingImageStatus(record?: ImageRecord, projectId?: string) {
  if (hasDramaCardImage(record, projectId)) return 'preserved'
  if (unfinished(record) || record?.variantRuns?.some(unfinished)) return 'pending'
  return 'missing'
}

export function missingImageScope(doc: MissingImageDocument | null, busy?: ReadonlySet<string>, projectId?: string) {
  const pending = new Set(busy)
  for (const batch of Object.values(doc?.generationBatches ?? {})) {
    for (const id of batch.remaining) pending.add(id)
  }
  const ids: string[] = []
  let preservedCount = 0, pendingCount = 0, reviewCount = 0
  for (const asset of doc?.library.assets ?? []) {
    if (asset.userDeleted || !isProductionAsset(asset)) continue
    const status = missingImageStatus(doc?.generation?.[asset.id], projectId)
    if (status === 'preserved') preservedCount++
    else if (status === 'pending' || pending.has(asset.id)) pendingCount++
    else if (asset.identityReview) reviewCount++
    else ids.push(asset.id)
  }
  return { ids, missingCount: ids.length, preservedCount, pendingCount, reviewCount }
}
