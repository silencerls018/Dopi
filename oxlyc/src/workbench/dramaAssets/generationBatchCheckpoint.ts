import type { BatchOptions } from './generation'
import type { DramaImageWriting } from './generationWriting'
import type { LibraryDocument } from './librarySession'

type ConfirmedOptions = Pick<BatchOptions, 'modelKey' | 'vendor' | 'imageSettings' | 'aspectByAsset' | 'imagePromptLanguage' |
  'regenerateIds' | 'leadId' | 'pauseForLead' | 'referenceOverrides' | 'outfitReferences' | 'turnaround' | 'missingOnly' | 'selectionOnly'>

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
