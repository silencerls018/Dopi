import type { ModelOption } from '../../../config/models'
import { findModelOptionByIdentifier } from '../adapters/modelOptionsAdapter'
import type { GenerationCanvasEdge, GenerationCanvasNode } from '../model/generationCanvasTypes'
import { isImageLikeGenerationNodeKind, isVideoLikeGenerationNodeKind } from '../model/generationNodeKinds'
import { nodeSelectedModelAddress } from './controls/parameterControlModel'
import { chooseDefaultModelOption } from './nodeModelArchetype'
import { buildNodeModelChangePatch } from './buildNodeModelChangePatch'
import { applyCharacterTurnaroundDefaults } from '../fixation/characterTurnaroundSettings'

/** Old turnaround nodes stored this providerless placeholder, not a user model choice. */
export function hasLegacyTurnaroundDefault(meta: Record<string, unknown>): boolean {
  return meta.modelKey === 'gpt-image-2-image-to-image'
    && !meta.modelVendor && !meta.vendor && !meta.imageModelVendor
}

export function needsAutomaticComposerModel(meta: Record<string, unknown>): boolean {
  return !nodeSelectedModelAddress(meta).modelKey || hasLegacyTurnaroundDefault(meta) || meta.pendingCharacterTurnaroundDefaults === true
}

export function resolveComposerModelOption(node: GenerationCanvasNode, options: readonly ModelOption[], favorites: readonly string[]): ModelOption | null {
  const meta = node.meta || {}
  const address = nodeSelectedModelAddress(meta)
  if (!address.modelKey || hasLegacyTurnaroundDefault(meta)) {
    return chooseDefaultModelOption(options, isImageLikeGenerationNodeKind(node.kind), isVideoLikeGenerationNodeKind(node.kind), favorites) || null
  }
  return findModelOptionByIdentifier(options, address.modelKey, address.vendorKey)
}

export function buildAutomaticComposerModelPatch(node: GenerationCanvasNode, option: ModelOption, options: readonly ModelOption[], nodes: GenerationCanvasNode[], edges: GenerationCanvasEdge[]) {
  const meta = node.meta || {}
  if (meta.pendingCharacterTurnaroundDefaults === true && nodeSelectedModelAddress(meta).modelKey && !hasLegacyTurnaroundDefault(meta)) {
    return { meta: applyCharacterTurnaroundDefaults(meta, option) }
  }
  // Drop the obsolete placeholder archetype before resolving the new model's reference mode.
  const target = hasLegacyTurnaroundDefault(node.meta || {}) ? { ...node, meta: { ...node.meta, archetype: undefined } } : node
  const patch = buildNodeModelChangePatch({ node: target, nodes, edges, modelOptions: options, value: option.value, vendor: option.vendor })
  if (meta.pendingCharacterTurnaroundDefaults !== true && node.meta?.aspect_ratio_user_set === true) {
    patch.meta.aspect_ratio = node.meta.aspect_ratio
    patch.meta.aspect_ratio_user_set = true
  }
  return patch
}
