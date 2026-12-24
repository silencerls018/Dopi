import { ensureCharacterBases } from '../../../electron/shared/drama/characterBases'
import type { SceneSupplement } from '../../../electron/shared/drama/sceneSupplements'
import type { DramaGenerationRecord, DramaReferenceOverrides } from './generation'
import type { DramaImageBatch } from './generationBatchPersistence'
import type { LibraryDocument } from './librarySession'
import type { DramaAsset, DramaLibrary } from './model'
import { mapPendingImageWritings } from './generationPreviewStore'

function omitKeys<T>(rows: Record<string, T>, ids: Set<string>) {
  return Object.fromEntries(Object.entries(rows).filter(([id]) => !ids.has(id)))
}

function hasReceipt(record?: DramaGenerationRecord) {
  const outstanding = (row: Pick<DramaGenerationRecord, 'status' | 'pendingUrl' | 'pendingUrls' | 'retrySameRun'>) =>
    row.status === 'running' || row.status === 'recoverable' || !!row.pendingUrl || !!row.pendingUrls?.length || !!row.retrySameRun
  return record && (outstanding(record) || record.variantRuns?.some(outstanding))
}

/** Keep an independent split when the original that once produced it is removed. */
function retainedSupplements(library: DramaLibrary, removed: Set<string>) {
  const rows: SceneSupplement[] = (library.supplements ?? []).filter(row => !removed.has(row.assetId))
  for (const rule of library.identityRules ?? []) {
    if (rule.kind !== 'split' || !removed.has(rule.sourceId) || removed.has(rule.targetId)) continue
    const child = library.assets.find(asset => asset.id === rule.targetId && !asset.archived)
    if (!child) continue
    for (const sceneId of new Set([null, ...child.usages.map(usage => usage.sceneId)])) {
      if (!rows.some(row => row.assetId === child.id && row.sceneId === sceneId))
        rows.push({ assetId: child.id, category: child.category, name: child.canonicalName, sceneId })
    }
  }
  return rows
}

function unassign(library: DramaLibrary, removed: Set<string>) {
  // A merged card may have multiple retired source rows. Replaying the original script must not undo that merge.
  const retired = new Set(library.assets.filter(asset => asset.archived).map(asset => asset.id))
  for (const rule of [...(library.identityRules ?? [])].reverse()) {
    if (rule.kind === 'merge' && removed.has(rule.targetId) && retired.has(rule.sourceId)) removed.add(rule.sourceId)
  }
  const supplements = retainedSupplements(library, removed)
  const identityRules = library.identityRules?.filter(rule => !removed.has(rule.sourceId) && !removed.has(rule.targetId))
  const assets = library.assets.map(asset => removed.has(asset.id)
    ? { ...asset, archived: true, userDeleted: true as const } : asset)
  return ensureCharacterBases({ ...library, assets, identityRules,
    ...(supplements.length || library.supplements ? { supplements } : {}) }, library)
}

function addAffectedOverrides(targets: Set<string>, removed: Set<string>, overrides?: DramaReferenceOverrides) {
  for (const [id, row] of Object.entries(overrides ?? {})) if (row.sourceId && removed.has(row.sourceId)) targets.add(id)
}

function pruneBatch(batch: DramaImageBatch, affected: Set<string>, removed: Set<string>, assets: Map<string, DramaAsset>) {
  const { settings } = batch
  const skipped = new Set(affected)
  addAffectedOverrides(skipped, removed, settings.referenceOverrides)
  addAffectedOverrides(skipped, removed, settings.outfitReferences)
  // A later queued edit may require a replacement that this batch was about to generate.
  // Never silently use an older approved image if that replacement will no longer run.
  const queued = new Set(batch.remaining)
  const dependents = new Map<string, string[]>()
  for (const id of queued) {
    const asset = assets.get(id)
    if (!asset || (asset.category === 'character' && settings.referenceOverrides?.[id] && asset.dependencies.length <= 1)) continue
    for (const { sourceId } of asset.dependencies) if (sourceId && queued.has(sourceId)) {
      const children = dependents.get(sourceId) ?? []
      children.push(id)
      dependents.set(sourceId, children)
    }
  }
  for (const id of skipped) for (const child of dependents.get(id) ?? []) skipped.add(child)
  const keep = (id: string) => !skipped.has(id)
  const remaining = batch.remaining.filter(keep)
  if (!remaining.length) return
  const lostLead = settings.leadId && skipped.has(settings.leadId)
  return { ...batch, remaining, total: batch.total - (batch.remaining.length - remaining.length),
    reviewReferences: batch.reviewReferences?.filter(keep), writing: omitKeys(batch.writing, skipped),
    settings: { ...settings, regenerateIds: settings.regenerateIds?.filter(keep),
      ...(lostLead && { leadId: undefined, pauseForLead: false }),
      ...(settings.turnaround && skipped.has(settings.turnaround.assetId) && { turnaround: undefined }),
      ...(settings.referenceOverrides && { referenceOverrides: omitKeys(settings.referenceOverrides, skipped) }),
      ...(settings.outfitReferences && { outfitReferences: omitKeys(settings.outfitReferences, skipped) }) } }
}

/** Remove cards from the editable inventory, preserving immutable source evidence and project media. */
export function removeLibraryAssets(doc: LibraryDocument, ids: readonly string[], generating?: ReadonlySet<string>): LibraryDocument {
  const removed = new Set(ids)
  const active = new Map(doc.library.assets.filter(asset => !asset.archived).map(asset => [asset.id, asset]))
  if (!removed.size || [...removed].some(id => !active.has(id))) throw Error('资产已变化，请重新选择要删除的资产。')
  const library = unassign(doc.library, removed)
  const affected = new Set(removed)
  for (const id of removed) {
    const host = active.get(id)?.propProduction?.hostId
    if (host) affected.add(host)
  }
  for (const asset of library.assets) {
    if (asset.archived) continue
    const old = active.get(asset.id)
    if (old && (old.dependencies !== asset.dependencies || old.propProduction !== asset.propProduction)) affected.add(asset.id)
  }
  // A saved batch is authorized for specific inputs. Never resume a dependent item with a different reference.
  const protectedIds = new Set(affected)
  const generationBatches: Record<string, DramaImageBatch> = {}
  for (const [id, batch] of Object.entries(doc.generationBatches ?? {})) {
    const next = pruneBatch(batch, affected, removed, active)
    if (next) generationBatches[id] = next
    const kept = new Set(next?.remaining)
    for (const key of batch.remaining) if (!kept.has(key)) protectedIds.add(key)
  }
  for (const [id, record] of Object.entries(doc.generation)) {
    if (record.runSources?.some(source => source.sourceId && removed.has(source.sourceId))) protectedIds.add(id)
  }
  for (const id of protectedIds) if (generating?.has(id) || hasReceipt(doc.generation[id]))
    throw Error('请先完成或找回这项资产及关联资产的生图任务，再删除。')
  const cleaned = mapPendingImageWritings(doc, pendingImageWriting => {
    const { context, ready } = pendingImageWriting
    const stale = new Set(affected)
    for (const overrides of [context.referenceOverrides, context.outfitReferences, ready?.referenceOverrides, ready?.outfitReferences])
      addAffectedOverrides(stale, removed, overrides)
    if ([...context.ids, ...context.initialIds, ...(ready?.prompts.map(([id]) => id) ?? [])].some(id => stale.has(id)))
      return undefined
    return pendingImageWriting
  })
  const source = doc.skillSource
  const skillSource = source && Array.isArray(source.raw?.dopi_asset_supplements)
    ? { ...source, raw: { ...source.raw, dopi_asset_supplements: library.supplements ?? [] } } : source
  return { ...cleaned, library, skillSource, layout: omitKeys(doc.layout, removed),
    candidateReviewChoices: doc.candidateReviewChoices && omitKeys(doc.candidateReviewChoices, removed),
    preparedImageWriting: doc.preparedImageWriting && omitKeys(doc.preparedImageWriting, affected),
    preparedImageWritingBySkill: doc.preparedImageWritingBySkill && omitKeys(doc.preparedImageWritingBySkill, affected),
    generationTextDrafts: doc.generationTextDrafts && omitKeys(doc.generationTextDrafts, affected),
    generationBatches: doc.generationBatches && generationBatches }
}
