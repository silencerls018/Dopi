import { readCachedModelOptions } from '../../../config/modelCatalogCache'
import { findModelOptionByIdentifier } from '../../../config/modelOptionResolvers'
import type { ModelOption } from '../../../config/models'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { isVideoLikeGenerationNodeKind } from '../model/generationNodeKinds'
import { nodeSelectedModelAddress, readMeta } from './controls/parameterControlModel'
import { parameterGroup } from './groupedParameterModel'
import { markdownDurationSetting, titleDurationSeconds } from './markdownVideoSettings'
import { resolveRenderedControls } from './nodeModelArchetype'

type TitledNode = Pick<GenerationCanvasNode, 'kind' | 'title'>

export function videoOptionForDuration(meta: Record<string, unknown>, options: readonly ModelOption[] = readCachedModelOptions('video') ?? []): ModelOption | null {
  const { modelKey, vendorKey } = nodeSelectedModelAddress(meta)
  if (!modelKey) return null
  const providers = vendorKey ? options.filter(option => option.vendor === vendorKey) : options
  return findModelOptionByIdentifier(providers, modelKey, vendorKey) ?? {
    value: modelKey, modelKey, modelAlias: readMeta(meta, 'modelAlias'), vendor: vendorKey, label: modelKey, meta,
  }
}

export function applyVideoDurationFromTitle(node: TitledNode, meta: Record<string, unknown>, option?: ModelOption | null) {
  if (!isVideoLikeGenerationNodeKind(node.kind) || meta.videoDurationFromTitle !== true) return meta
  const seconds = titleDurationSeconds(node.title)
  if (seconds === null) return meta
  const controls = resolveRenderedControls(option ?? videoOptionForDuration(meta), meta, false, true)
  const setting = markdownDurationSetting(controls, seconds)
  return setting ? { ...meta, ...setting.patch } : meta
}

/** The canvas default applies when a new video did not receive an explicit duration. */
export function inheritVideoDurationFromTitle(
  node: TitledNode,
  meta: Record<string, unknown>,
  defaults?: Record<string, unknown>,
  supplied?: Record<string, unknown>,
) {
  if (!isVideoLikeGenerationNodeKind(node.kind)) return meta
  const explicitDuration = Object.entries(supplied ?? {}).some(([key, value]) =>
    value !== undefined && parameterGroup({ key }) === 'duration')
  if (defaults?.videoDurationFromTitle === false || supplied?.videoDurationFromTitle === false || explicitDuration)
    return meta.videoDurationFromTitle === true ? { ...meta, videoDurationFromTitle: false } : meta
  return applyVideoDurationFromTitle(node, { ...meta, videoDurationFromTitle: true })
}
