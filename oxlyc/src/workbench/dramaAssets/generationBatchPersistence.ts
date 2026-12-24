import { activeDramaGenerationAssets, canRetryDramaAsset, recoverDramaGeneration, runDramaGenerationBatch, type BatchOptions, type DramaGenerationSummary } from './generation'
import type { DramaImageWriting } from './generationWriting'
import type { LibraryDocument, LibrarySession } from './librarySession'
import { bindDramaImage } from './persistence'
import { pendingImageWritings, removePendingImageWriting } from './generationPreviewStore'

type ConfirmedOptions = Pick<BatchOptions, 'modelKey' | 'vendor' | 'imageSettings' | 'imagePromptLanguage' |
  'regenerateIds' | 'leadId' | 'pauseForLead' | 'referenceOverrides' | 'outfitReferences' | 'turnaround'>

export type DramaImageBatch = {
  id: string
  total: number
  remaining: string[]
  settings: ConfirmedOptions
  reviewReferences?: string[]
  writing: Record<string, DramaImageWriting>
}

/** The owning session commits this change in the same revision as the finished asset. */
export function removeDramaBatchItems(doc: LibraryDocument, id: string, removed: ReadonlySet<string>): LibraryDocument {
  const batch = doc.generationBatches?.[id]
  if (!batch) return doc
  const remaining = batch.remaining.filter(assetId => !removed.has(assetId))
  if (remaining.length === batch.remaining.length) return doc
  const batches = { ...doc.generationBatches }
  if (remaining.length) {
    const writing = { ...batch.writing }
    for (const assetId of removed) delete writing[assetId]
    batches[id] = { ...batch, remaining, writing }
  } else delete batches[id]
  return { ...doc, generationBatches: batches }
}

export function savedDramaBatchAssetIds(doc: LibraryDocument | null, retryOnly = false): Set<string> {
  const occupied = new Set<string>()
  if (!doc) return occupied
  for (const batch of Object.values(doc.generationBatches ?? {})) {
    for (const id of batch.remaining) {
      const record = doc.generation[id]
      if (retryOnly && record?.batchId === batch.id && canRetryDramaAsset(record) && !record.retrySameRun) continue
      occupied.add(id)
    }
  }
  return occupied
}

export function runPersistentDramaBatch(session: LibrarySession, options: BatchOptions, writingPreviewId?: string) {
  const id = crypto.randomUUID()
  return runDramaGenerationBatch({ ...options,
    savedBatchAssetIds: savedDramaBatchAssetIds(session.snapshot().document, options.retryOnly),
    onPrepared: async (ids, writing) => {
      if (!ids.length) return
      const { modelKey, vendor, imageSettings, imagePromptLanguage, regenerateIds, leadId, pauseForLead, referenceOverrides, outfitReferences, turnaround } = options
      const checkpoint: DramaImageBatch = { id, total: ids.length, remaining: ids, writing: Object.fromEntries(writing),
        settings: { modelKey, vendor, imageSettings, imagePromptLanguage, regenerateIds, leadId, pauseForLead, referenceOverrides, outfitReferences, turnaround },
        reviewReferences: options.reviewReferenceIds && [...options.reviewReferenceIds] }
      await session.update(doc => {
        if (!doc) throw new Error('资产库已关闭。')
        const selected = new Set(ids)
        const occupied = savedDramaBatchAssetIds(doc, options.retryOnly)
        if (ids.some(assetId => occupied.has(assetId))) {
          throw new Error('所选资产已有已保存的生图批次，请继续原批次或结束该批次后重新生成。')
        }
        let next = doc
        for (const saved of Object.values(doc.generationBatches ?? {})) {
          const overlap = saved.remaining.filter(assetId => selected.has(assetId))
          if (!overlap.length) continue
          // An explicit retry can change the model or prompt after a confirmed failure.
          next = removeDramaBatchItems(next, saved.id, new Set(overlap))
        }
        if (writingPreviewId) {
          const submitted = pendingImageWritings(next).find(item => item.id === writingPreviewId)
          if (!submitted?.ready || submitted.ready.stale) throw new Error('写词预览已更新，请重新核对。')
          next = removePendingImageWriting(next, writingPreviewId)
        }
        return { ...next, generationBatches: { ...next.generationBatches, [id]: checkpoint } }
      })
    },
    onUpdate: (assetId, record) => session.record(assetId, record, id),
  })
}

const resuming = new Set<string>()

/** Re-authorization is explicit. Poll existing submissions before allocating a new spend grant. */
export async function resumeDramaImageBatch(session: LibrarySession, id: string): Promise<DramaGenerationSummary | undefined> {
  const current = () => session.snapshot().document?.generationBatches?.[id]
  const batch = current()
  if (!batch) return
  if (resuming.has(id) || batch.remaining.some(assetId => activeDramaGenerationAssets(session.projectId)?.has(assetId))) {
    throw new Error('该生图批次正在处理。')
  }
  resuming.add(id)
  try {
    const document = session.snapshot().document!
    const io = { projectId: session.projectId, assets: document.library.assets, readRecords: session.records, bindImage: bindDramaImage,
      onUpdate: (assetId: string, record: Parameters<LibrarySession['record']>[1]) => session.record(assetId, record, id) }
    // Sequential submission leaves at most one outstanding asset in a saved batch.
    for (const assetId of batch.remaining) {
      const record = session.records()[assetId]
      if (record?.batchId === id && (record.status === 'recoverable' || record.status === 'running') && (record.pendingUrl || record.query)) {
        await recoverDramaGeneration({ ...io, assetId })
      }
    }
    const saved = current()
    if (!saved) return
    const regenerate = new Set(saved.settings.turnaround ? [saved.settings.turnaround.assetId] : saved.settings.regenerateIds)
    const resolved = new Set(saved.remaining.filter(assetId => {
      const record = session.records()[assetId]
      return !regenerate.has(assetId) && record?.batchId !== id && !!record?.selected?.url
    }))
    if (resolved.size) await session.update(doc => removeDramaBatchItems(doc!, id, resolved))
    const pending = current()
    if (!pending) return
    const options = { ...io, ...pending.settings, assetIds: pending.remaining, resumeBatchId: id,
      writeMissingPrompts: true, reviewReferenceIds: new Set(pending.reviewReferences),
      reviewedWriting: new Map(Object.entries(pending.writing)) }
    return await runDramaGenerationBatch(options)
  } finally { resuming.delete(id) }
}
