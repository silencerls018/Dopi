import type { DramaGenerationPreviewContext } from './generationPreviewSession'
import { dramaReservedAssetNames, isFinalDramaTurnaround, namedDramaImages } from '../../../electron/shared/drama/imageVersions'
import { imagePromptBody } from './imagePromptBody'
import type { LibraryDocument } from './librarySession'
import type { DramaAsset } from './model'
import { assetText } from './assetText'

export type PreviewTarget = Pick<DramaGenerationPreviewContext,
  'initialIds' | 'force' | 'retryOnly' | 'projectMissing' | 'selectionOnly' | 'versionPrompt' | 'imagePromptLanguage'>

/** A preview belongs to its exact request, even if another image has the same name or prompt. */
export function matchesPreviewTarget(previous: PreviewTarget, requested: PreviewTarget) {
  if ((previous.imagePromptLanguage ?? 'en') !== (requested.imagePromptLanguage ?? 'en') ||
      !!previous.projectMissing !== !!requested.projectMissing || !!previous.retryOnly !== !!requested.retryOnly ||
      !!previous.selectionOnly !== !!requested.selectionOnly ||
      previous.force !== requested.force || previous.initialIds.length !== requested.initialIds.length) return false
  const ids = new Set(previous.initialIds)
  if (ids.size !== new Set(requested.initialIds).size || !requested.initialIds.every(id => ids.has(id))) return false
  const a = previous.versionPrompt
  const b = requested.versionPrompt
  if (!a || !b) return a === b
  if (a.assetId !== b.assetId || !ids.has(a.assetId) || a.prompt !== b.prompt || a.negativePrompt !== b.negativePrompt) return false
  return 'mediaKey' in a
    ? 'mediaKey' in b && a.mediaKey === b.mediaKey && !!a.fromAssetCard === !!b.fromAssetCard
    : 'stateLabel' in b && a.stateLabel === b.stateLabel && a.promptLanguage === b.promptLanguage
}

/** An unmodified project plan can expand dependencies. Unchecking a row is an explicit limit. */
export function generationSelectionOnly({ selectionOnly, projectMissing, initialIds, ids }:
  Pick<DramaGenerationPreviewContext, 'selectionOnly' | 'projectMissing' | 'initialIds' | 'ids'>) {
  return !!selectionOnly || !!projectMissing && ids.length < initialIds.length
}

/** A user can narrow the checklist in the panel, but a saved result cannot widen it. */
export function withinPreviewSelection(context: DramaGenerationPreviewContext, writing?: Iterable<string>) {
  if (!generationSelectionOnly(context)) return true
  const initial = new Set(context.initialIds)
  const selected = new Set(context.ids)
  if (!selected.size || context.ids.some(id => !initial.has(id))) return false
  if (writing) for (const id of writing) if (!selected.has(id)) return false
  return true
}

export function describePreviewAssets(ids: string[], assets: DramaAsset[], projectMissing?: boolean) {
  if (projectMissing) return '全剧缺失素材'
  const asset = assets.find(item => item.id === ids[0])
  if (!asset) return ids.length ? `${ids.length} 项资产` : '所选资产'
  const name = asset.variant && !asset.name.includes(asset.variant) ? `${asset.name}（${asset.variant}）` : asset.name
  return ids.length > 1 ? `${name} 等 ${ids.length} 项` : name
}

/** Reuse the gallery's candidate numbers, including names reserved by other cards.
 * Do not expose internal media keys or Skill ids in the preview switcher. */
export function describePreviewTarget(context: DramaGenerationPreviewContext, assets: DramaAsset[], generation: LibraryDocument['generation']) {
  const restricted = generationSelectionOnly(context)
  const title = describePreviewAssets(context.ids, assets, context.projectMissing && !restricted)
  if (restricted) return title + ' · ' + assetText('仅补所选缺图')
  if (context.projectMissing || context.ids.length !== 1) return title
  const version = context.versionPrompt
  if (!version) return context.retryOnly ? title + ' · 重试' : title
  if ('stateLabel' in version) return title + ' · ' + version.stateLabel
  const asset = assets.find(item => item.id === version.assetId)
  const record = generation[version.assetId]
  const choice = asset && namedDramaImages(asset.name, record, dramaReservedAssetNames(assets))
    .find(item => item.image.mediaKey === version.mediaKey)
  if (!asset || !choice) return title + ' · 原图已变更'
  const label = choice.role === 'selected' ? isFinalDramaTurnaround(record) ? '正式三视图' : '定稿图'
    : choice.role === 'provisional' ? '暂用图' : '候选图 ' + choice.name.slice(asset.name.length + 1)
  const edit = record.editedPrompts?.[version.mediaKey]
  const source = edit && imagePromptBody(edit) === imagePromptBody(version) ? '已改用词'
    : version.fromAssetCard ? '再生成' : '图片原词'
  return [title, label, source].join(' · ')
}
