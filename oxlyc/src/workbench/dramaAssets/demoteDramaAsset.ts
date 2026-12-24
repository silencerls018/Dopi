import { parseOxlycLocalAssetUrl } from '../../../electron/shared/oxlycLocalAssetUrl'
import type { DramaGenerationRecord, DramaImageRef, DramaReferenceOverrides } from './generation'
import type { LibraryDocument } from './librarySession'
import { mapPendingImageWritings } from './generationPreviewStore'

function localPath(projectId: string, url?: string) {
  const file = parseOxlycLocalAssetUrl(url)
  return file?.projectId === projectId ? file.relativePath : undefined
}

/** Legacy documents may hold a selected or provisional image outside history. Keep numbered versions in their original order. */
export function dramaHistoryWithChoices(record?: DramaGenerationRecord): DramaImageRef[] {
  const images = new Map<string, DramaImageRef>()
  for (const image of [record?.selected, record?.provisional, ...(record?.history ?? [])].reverse()) {
    if (!image) continue
    const path = localPath(image.projectId, image.url)
    const identity = JSON.stringify([image.projectId, path || image.mediaKey || image.url])
    images.set(identity, !image.mediaKey && path ? { ...image, mediaKey: path } : image)
  }
  return [...images.values()].reverse()
}

function statusAfterRemoval(record: DramaGenerationRecord, selected: DramaImageRef | undefined, hasCandidates: boolean): DramaGenerationRecord['status'] {
  if (record.status === 'running' || record.status === 'recoverable' || record.status === 'failed') return record.status
  return selected ? 'ready' : hasCandidates ? 'review' : 'idle'
}

/** A delayed canvas action must never clear a newer final or an unrelated card sharing the same file. */
export function demoteDramaAsset(doc: LibraryDocument, projectId: string, assetId: string, expectedUrl: string): LibraryDocument {
  const record = doc.generation[assetId]
  const selected = record?.selected
  if (!projectId || !expectedUrl || !selected?.url || selected.projectId !== projectId) return doc
  const file = parseOxlycLocalAssetUrl(selected.url)
  if (file ? file.projectId !== projectId || file.relativePath !== localPath(projectId, expectedUrl) : selected.url !== expectedUrl) return doc
  const next: DramaGenerationRecord = { ...record, selected: undefined, provisional: undefined, finalDemoted: true,
    history: dramaHistoryWithChoices(record), status: statusAfterRemoval(record, undefined, true) }
  const choices = doc.candidateReviewChoices
  return { ...doc, generation: { ...doc.generation, [assetId]: next },
    ...(choices?.[assetId] && { candidateReviewChoices: mapEntries(choices, (item, id) => id === assetId ? undefined : item) }) }
}

function mapEntries<T>(values: Record<string, T>, change: (item: T, key: string) => T | undefined): Record<string, T> {
  let next = values
  for (const [key, item] of Object.entries(values)) {
    const value = change(item, key)
    if (value === item) continue
    if (next === values) next = { ...values }
    if (value === undefined) delete next[key]
    else next[key] = value
  }
  return next
}

function without<T>(items: T[], matches: (item: T) => boolean): T[] {
  const kept = items.filter(item => !matches(item))
  return kept.length === items.length ? items : kept
}

/** Called only for an explicitly confirmed file removal. Equality here is project + file path, never content or name. */
export function removeDramaMedia(doc: LibraryDocument, projectId: string, urls: readonly string[]): LibraryDocument {
  const paths = new Set(urls.flatMap(url => localPath(projectId, url) ?? []))
  if (!projectId || !paths.size) return doc
  const removedUrl = (url: string) => paths.has(localPath(projectId, url) ?? '')
  const removed = (image: DramaImageRef) => image.projectId === projectId &&
    (image.url ? removedUrl(image.url) : paths.has(image.mediaKey))
  // A legacy image may store an opaque key alongside its project URL. Its version metadata uses the key.
  const keys = new Set(paths)
  for (const record of Object.values(doc.generation)) {
    for (const image of [record.selected, record.provisional, ...(record.history ?? []), ...Object.values(record.externalReferences ?? {})]) {
      if (image?.mediaKey && removed(image)) keys.add(image.mediaKey)
    }
  }
  const removedSource = (source: { mediaKey: string }) => keys.has(source.mediaKey)
  const keepVersion = <T>(value: T, key: string) => keys.has(key) ? undefined : value
  function cleanReceipt<T extends Pick<DramaGenerationRecord, 'pendingUrl' | 'pendingUrls' | 'query' | 'status'>>(receipt: T): T {
    const kept = receipt.pendingUrls && without(receipt.pendingUrls, removedUrl)
    const lostFirst = receipt.pendingUrl && removedUrl(receipt.pendingUrl)
    if (!lostFirst && kept === receipt.pendingUrls) return receipt
    const pendingUrl = lostFirst ? kept?.[0] : receipt.pendingUrl ?? kept?.[0]
    const unrecoverable = !pendingUrl && !receipt.query && receipt.status === 'recoverable'
    return { ...receipt, pendingUrl, pendingUrls: kept?.length ? kept : undefined,
      ...(unrecoverable && { status: 'failed', error: '待保存的项目图片已移除。' }) }
  }
  const generation = mapEntries(doc.generation, record => {
    const receipt = cleanReceipt(record)
    const variants = record.variantRuns?.map(cleanReceipt)
    const changedVariants = variants?.some((variant, i) => variant !== record.variantRuns?.[i])
    const selected = record.selected && removed(record.selected) ? undefined : record.selected
    const provisional = record.provisional && removed(record.provisional) ? undefined : record.provisional
    const history = record.history && without(record.history, removed)
    const externalReferences = record.externalReferences && mapEntries(record.externalReferences, image => removed(image) ? undefined : image)
    const sourcesByImage = record.sourcesByImage && mapEntries(record.sourcesByImage, (sources, key) =>
      keys.has(key) ? undefined : without(sources, removedSource))
    const turnaroundSources = record.turnaroundSources && mapEntries(record.turnaroundSources, (source, sheet) =>
      keys.has(source) || keys.has(sheet) ? undefined : source)
    const editedPrompts = record.editedPrompts && mapEntries(record.editedPrompts, keepVersion)
    const writingByImage = record.writingByImage && mapEntries(record.writingByImage, keepVersion)
    const runSources = record.runSources && without(record.runSources, removedSource)
    const runReferences = record.runReferences && without(record.runReferences, removedUrl)
    const lostPortrait = record.runTurnaroundSource && keys.has(record.runTurnaroundSource)
    const changedImages = selected !== record.selected || provisional !== record.provisional || history !== record.history
    if (!changedImages && receipt === record && !changedVariants && !lostPortrait &&
      externalReferences === record.externalReferences && sourcesByImage === record.sourcesByImage &&
      turnaroundSources === record.turnaroundSources && editedPrompts === record.editedPrompts && writingByImage === record.writingByImage &&
      runSources === record.runSources && runReferences === record.runReferences) return record
    return { ...receipt, selected, provisional, history: history ?? [], externalReferences, sourcesByImage, turnaroundSources,
      editedPrompts, writingByImage, runSources, runReferences,
      ...(changedVariants && { variantRuns: variants }),
      ...(changedImages && { status: statusAfterRemoval(receipt, selected, !!provisional || !!history?.length) }),
      ...(!selected && (record.selected || provisional !== record.provisional) && { finalDemoted: true as const }),
      ...(lostPortrait && { runTurnaroundSource: undefined, candidateOnly: true }) }
  })
  const candidateReviewChoices = doc.candidateReviewChoices && mapEntries(doc.candidateReviewChoices, choice =>
    keys.has(choice.key) || choice.previous && keys.has(choice.previous) ? undefined : choice)

  const cleanOverrides = (overrides?: DramaReferenceOverrides) =>
    overrides && mapEntries(overrides, entry => removed(entry.image) ? undefined : entry)
  const generationBatches = doc.generationBatches && mapEntries(doc.generationBatches, batch => {
    const { settings } = batch
    const referenceOverrides = cleanOverrides(settings.referenceOverrides)
    const outfitReferences = cleanOverrides(settings.outfitReferences)
    const turnaround = settings.turnaround && keys.has(settings.turnaround.sourceMediaKey) ? undefined : settings.turnaround
    if (referenceOverrides === settings.referenceOverrides && outfitReferences === settings.outfitReferences &&
      turnaround === settings.turnaround) return batch
    // A paid item approved with this input must not resume silently using another reference.
    const affected = (id: string) => !!(settings.referenceOverrides?.[id] && !referenceOverrides?.[id] ||
      settings.outfitReferences?.[id] && !outfitReferences?.[id] || !turnaround && settings.turnaround?.assetId === id)
    const remaining = without(batch.remaining, affected)
    if (!remaining.length) return
    return { ...batch, remaining, settings: { ...settings, turnaround, referenceOverrides, outfitReferences },
      writing: mapEntries(batch.writing, (item, id) => affected(id) ? undefined : item) }
  })
  const cleaned = mapPendingImageWritings(doc, pendingImageWriting => {
    const { context, ready } = pendingImageWriting
    const referenceOverrides = cleanOverrides(context.referenceOverrides)
    const outfitReferences = cleanOverrides(context.outfitReferences)
    const version = context.versionPrompt
    const lostVersion = version && 'mediaKey' in version && keys.has(version.mediaKey)
    // Never turn a removed image's draft into an unrelated card-level preview.
    if (lostVersion) return undefined
    if (referenceOverrides !== context.referenceOverrides || outfitReferences !== context.outfitReferences ||
      ready && (cleanOverrides(ready.referenceOverrides) !== ready.referenceOverrides || cleanOverrides(ready.outfitReferences) !== ready.outfitReferences)) {
      return { id: pendingImageWriting.id, context: { ...context, referenceOverrides, outfitReferences } }
    }
    return pendingImageWriting
  })
  if (generation === doc.generation && candidateReviewChoices === doc.candidateReviewChoices &&
    generationBatches === doc.generationBatches && cleaned === doc) return doc
  return { ...cleaned, generation, candidateReviewChoices, generationBatches }
}
