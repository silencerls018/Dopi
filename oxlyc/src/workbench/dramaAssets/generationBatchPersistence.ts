import { activeDramaGenerationAssets, canRetryDramaAsset, recoverDramaGeneration, runDramaGenerationBatch, type BatchOptions, type DramaGenerationSummary } from './generation'
import { removeDramaBatchItems, type DramaImageBatch } from './generationBatchCheckpoint'
import type { LibraryDocument, LibrarySession } from './librarySession'
import { bindDramaImage } from './persistence'
import { pendingImageWritings, removePendingImageWriting } from './generationPreviewStore'
import { generationSelectionOnly, withinPreviewSelection } from './generationPreviewTarget'
import { missingImageStatus } from '../../../electron/shared/drama/missingImages'

export { removeDramaBatchItems, type DramaImageBatch } from './generationBatchCheckpoint'

export function savedDramaBatchAssetIds(doc: LibraryDocument | null, retryOnly = false): Set<string> {
  const occupied = new Set<string>()
  if (!doc) return occupied
  for (const batch of Object.values(doc.generationBatches ?? {})) {
    for (const id of batch.remaining) {
      const record = doc.generation[id]
      if (retryOnly && record?.batchId === batch.id && canRetryDramaAsset(record)) continue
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
        settings: { modelKey, vendor, imageSettings, imagePromptLanguage, regenerateIds, leadId, pauseForLead, referenceOverrides, outfitReferences, turnaround,
          missingOnly: options.missingOnly, selectionOnly: options.selectionOnly, aspectByAsset: options.aspectByAsset },
        reviewReferences: options.reviewReferenceIds && [...options.reviewReferenceIds] }
      await session.update(doc => {
        if (!doc) throw new Error('资产库已关闭。')
        const selected = new Set(ids)
        const occupied = savedDramaBatchAssetIds(doc, options.retryOnly)
        if (options.missingOnly && ids.some(assetId => missingImageStatus(doc.generation[assetId], session.projectId) !== 'missing')) {
          throw new Error('部分资产已经有图片或任务，请重新核对缺图清单。')
        }
        if (ids.some(assetId => occupied.has(assetId))) {
          throw new Error('所选资产已有已保存的生图批次，请继续原批次或结束该批次后重新生成。')
        }
        if (options.retryOnly && ids.some(assetId => !canRetryDramaAsset(doc.generation[assetId]))) {
          throw new Error('失败项的任务状态已更新，请重新核对后再试。')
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
          if (!submitted?.ready || submitted.ready.stale || generationSelectionOnly(submitted.context) !== !!options.selectionOnly) {
            throw new Error('写词预览已更新，请重新核对。')
          }
          if (options.selectionOnly) {
            const approved = new Set(submitted.ready.prompts.map(([assetId]) => assetId))
            if (approved.size !== selected.size || !withinPreviewSelection(submitted.context, approved) || ids.some(assetId => !approved.has(assetId))) {
              throw new Error('资产范围已变化，请重新预览提示词。')
            }
          }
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
      return !regenerate.has(assetId) && record?.batchId !== id &&
        (saved.settings.missingOnly ? missingImageStatus(record, session.projectId) !== 'missing' : !!record?.selected?.url)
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
