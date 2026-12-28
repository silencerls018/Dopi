import { flowLabel } from './assetFlowLabels'
import { activeDramaGenerationAssets, addDramaCandidate, canReviewDramaImages, selectDramaImage, type DramaGenerationRecord } from './generation'
import { isProductionAsset } from '../../../electron/shared/drama/productionRules'
import { isDramaImageKey } from '../../../electron/shared/drama/managedImageKey'
import { isPreviewUnavailable, type PreviewCacheBridge } from '../../../electron/media/previewCacheContract'
import { parseOxlycLocalAssetUrl } from '../../media/oxlycLocalAssetUrl'
import type { LibraryDocument } from './librarySession'
import type { DramaImageRef } from './persistence'

export type CandidateChoice = { key: string; previous?: string }
export type CandidateReviewChoices = Record<string, CandidateChoice>

function sameImage(a: DramaImageRef | undefined, b: DramaImageRef) {
  return a?.projectId === b.projectId && a.mediaKey === b.mediaKey
}

/** Older projects may have used a temporary video reference without putting it in history. */
export function clearProvisionalChoice(doc: LibraryDocument | null, projectId: string, assetId: string, image: DramaImageRef): LibraryDocument {
  const record = doc?.generation[assetId]
  const current = record?.provisional
  if (!doc || !record || !current || projectId !== image.projectId || !sameImage(current, image) ||
      !doc.library.assets.some(asset => asset.id === assetId && !asset.archived)) throw Error(flowLabel('暂用图已变化，请重新打开选图。'))
  if (record.status === 'running' || record.status === 'recoverable' || activeDramaGenerationAssets(projectId)?.has(assetId)) {
    throw Error(flowLabel('请先完成或找回当前生成任务。'))
  }
  const status = record.status === 'failed' ? 'failed' : record.selected ? 'ready' : 'review'
  const next: DramaGenerationRecord = { ...record, status, provisional: undefined, history: addDramaCandidate(record.history ?? [], current) }
  return { ...doc, generation: { ...doc.generation, [assetId]: next } }
}

export function dramaCandidateRemovalIssue(record: DramaGenerationRecord | undefined, image: DramaImageRef): string | undefined {
  if (!record || !image.mediaKey) return flowLabel('候选图已移除或发生变化，请重新选择。')
  if (record.status === 'running' || record.status === 'recoverable') return flowLabel('请先完成或找回当前生成任务。')
  if (sameImage(record.selected, image)) return flowLabel('请先选定另一张定稿图，再移除这张图片。')
  const versions = [record.selected, record.provisional, ...(record.history ?? [])]
  if (!versions.some(version => sameImage(version, image))) return flowLabel('候选图已移除或发生变化，请重新选择。')
  if (versions.some(version => version?.projectId === image.projectId && version.mediaKey !== image.mediaKey &&
      record.turnaroundSources?.[version.mediaKey] === image.mediaKey)) {
    return flowLabel('这张底图仍用于三视图，请先移除由它生成的三视图。')
  }
}

/** Remove an asset's association with the image. Canvas references and shared on-disk media remain independent. */
export function removeDramaCandidate(doc: LibraryDocument | null, projectId: string, assetId: string, image: DramaImageRef): LibraryDocument {
  if (!doc || !doc.library.assets.some(asset => asset.id === assetId && !asset.archived)) throw Error(flowLabel('资产已归档或移除，请重新选择。'))
  if (image.projectId !== projectId) throw Error(flowLabel('候选图不属于当前项目。'))
  if (activeDramaGenerationAssets(projectId)?.has(assetId)) throw Error(flowLabel('请先完成当前生成任务。'))
  const record = doc.generation[assetId]
  const issue = dramaCandidateRemovalIssue(record, image)
  if (issue) throw Error(issue)
  const key = image.mediaKey
  const history = (record.history ?? []).filter(version => !sameImage(version, image))
  const provisional = sameImage(record.provisional, image) ? undefined : record.provisional
  const status = record.status === 'failed' ? record.status : record.selected ? 'ready' : provisional || history.length ? 'review' : 'idle'
  function withoutImage<T>(entries?: Record<string, T>) {
    if (!entries || !Object.prototype.hasOwnProperty.call(entries, key)) return entries
    const retained = { ...entries }
    delete retained[key]
    return retained
  }
  const next: DramaGenerationRecord = {
    ...record, history, provisional, status,
    sourcesByImage: withoutImage(record.sourcesByImage), writingByImage: withoutImage(record.writingByImage),
    editedPrompts: withoutImage(record.editedPrompts),
    // Old backups can contain sheet/source pairs for versions no longer in the gallery.
    turnaroundSources: record.turnaroundSources && Object.fromEntries(Object.entries(record.turnaroundSources)
      .filter(([sheet, base]) => sheet !== key && base !== key)),
  }
  const generation = { ...doc.generation, [assetId]: next }
  if (doc.candidateReviewChoices?.[assetId]?.key !== key) return { ...doc, generation }
  const choices = { ...doc.candidateReviewChoices }
  delete choices[assetId]
  return { ...doc, generation, candidateReviewChoices: choices }
}

function sameChoice(a?: CandidateChoice, b?: CandidateChoice) {
  return a?.key === b?.key && a?.previous === b?.previous
}

export function candidateImage(doc: LibraryDocument, projectId: string, id: string, choice: CandidateChoice) {
  const record = doc.generation[id]
  if (!canReviewDramaImages(record) || record.selected?.mediaKey !== choice.previous ||
      !doc.library.assets.some(a => a.id === id && isProductionAsset(a))) return
  return [...record.history, record.provisional].find(image => image?.projectId === projectId && image.mediaKey === choice.key && image.url)
}

/** A saved pick may be on a different page and have no mounted <img>. Check
 * only the requested originals, never generating previews or changing drafts. */
export async function unavailableCandidate(doc: LibraryDocument, projectId: string, shown: CandidateReviewChoices,
  previews?: Pick<PreviewCacheBridge, 'lookup'>): Promise<string | undefined> {
  const pending: { id: string; url: string }[] = []
  for (const [id, choice] of Object.entries(shown)) {
    const image = candidateImage(doc, projectId, id, choice)
    if (!image || !isDramaImageKey(image.mediaKey)) continue
    const file = parseOxlycLocalAssetUrl(image.url)
    if (file?.projectId !== projectId || file.relativePath !== image.mediaKey) return id
    pending.push({ id, url: image.url })
  }
  if (!previews?.lookup) return
  for (let start = 0; start < pending.length; start += 128) {
    const batch = pending.slice(start, start + 128)
    const results = await previews.lookup(batch.map(({ url }) => ({ projectId, url, kind: 'image', profile: 'thumbnail' })))
    const missing = results.findIndex(isPreviewUnavailable)
    if (missing >= 0) return batch[missing].id
  }
}

function assertUnchanged(doc: LibraryDocument, id: string, expected?: CandidateChoice) {
  if (!sameChoice(doc.candidateReviewChoices?.[id], expected)) throw Error(flowLabel('这项选图已更新，请核对后再试。'))
}

export function setCandidateChoice(doc: LibraryDocument, projectId: string, id: string,
  expected: CandidateChoice | undefined, next?: CandidateChoice): LibraryDocument {
  assertUnchanged(doc, id, expected)
  if (next && !candidateImage(doc, projectId, id, next)) throw Error(flowLabel('候选图或定稿已变化，请重新选择。'))
  const choices = { ...doc.candidateReviewChoices }
  if (next) choices[id] = next
  else delete choices[id]
  return { ...doc, candidateReviewChoices: choices }
}

/** Validate the copies shown for this scope before changing any final or removing its draft. */
export function commitCandidateChoices(doc: LibraryDocument, projectId: string, shown: CandidateReviewChoices): LibraryDocument {
  const choices = { ...doc.candidateReviewChoices }
  const generation = { ...doc.generation }
  for (const [id, choice] of Object.entries(shown)) {
    assertUnchanged(doc, id, choice)
    const image = candidateImage(doc, projectId, id, choice)
    if (!image) throw Error(flowLabel('候选图或定稿已变化，请核对后再保存。'))
    generation[id] = selectDramaImage(generation[id], image)
    delete choices[id]
  }
  return { ...doc, generation, candidateReviewChoices: choices }
}
