import type { ModelOption } from '../../../config/models'
import { readModelOptionsSnapshot } from '../../../config/modelCatalogCache'
import { findModelOptionByIdentifier } from '../adapters/modelOptionsAdapter'
import type { GenerationCanvasEdge, GenerationCanvasNode } from '../model/generationCanvasTypes'
import { getGenerationNodeExecutionKind, isImageLikeGenerationNodeKind, isVideoLikeGenerationNodeKind } from '../model/generationNodeKinds'
import { modelAspectRatioPatch, nodeSelectedModelAddress } from './controls/parameterControlModel'
import { chooseDefaultModelOption, resolveArchetypeForOption, resolveRenderedControls } from './nodeModelArchetype'
import { initialImageInputMode } from './controls/archetypeMeta'
import { ASPECT_RATIO_KEYS, normalizeAspectRatioToWH, readFiniteNumber } from './aspectRatio'
import { buildNodeModelChangePatch } from './buildNodeModelChangePatch'
import { applyCharacterTurnaroundDefaults } from '../fixation/characterTurnaroundSettings'
import { applyGenerationChoice, readGenerationChoice, rememberedOption } from './nodeGenerationMemory'

/** Sample the preference once, at insertion. Loading or editing an older project must
 * never consult the current user's last choice for its existing unassigned nodes. */
export function newNodeGenerationMeta(
  draft: Pick<GenerationCanvasNode, 'kind' | 'prompt'>, meta: Record<string, unknown>,
): Record<string, unknown> {
  const execution = getGenerationNodeExecutionKind(draft.kind)
  if (!execution || nodeSelectedModelAddress(meta).modelKey || meta.pendingCharacterTurnaroundDefaults
    || meta.pendingGenerationChoice || meta.modelVendor || meta.vendor) return meta
  const choice = readGenerationChoice(execution)
  if (!choice) return meta
  const { options } = readModelOptionsSnapshot(execution)
  const suppliedAspect = !meta.linkedImageAspectRatio && ASPECT_RATIO_KEYS.some(key => normalizeAspectRatioToWH(meta[key]))
  const pending = { ...meta, ...(suppliedAspect && { aspect_ratio_user_set: true }), pendingGenerationChoice: choice }
  // A dragged wire is attached immediately after insertion. Wait for the edge
  // so the normal reference-mode and source-aspect rules can run first.
  if (!options?.length || meta.linkedImageAspectRatio) return pending
  const option = rememberedOption(choice, options)
  if (!option) return meta
  // The real title is applied by inheritVideoDurationFromTitle after insertion.
  const node = { kind: draft.kind, title: '', prompt: draft.prompt, id: 'new', position: { x: 0, y: 0 }, meta: pending }
  return buildAutomaticComposerModelPatch(node, option, options, [], []).meta
}

/** Old turnaround nodes stored this providerless placeholder, not a user model choice. */
export function hasLegacyTurnaroundDefault(meta: Record<string, unknown>): boolean {
  return meta.modelKey === 'gpt-image-2-image-to-image'
    && !meta.modelVendor && !meta.vendor && !meta.imageModelVendor
}

export function needsAutomaticComposerModel(meta: Record<string, unknown>): boolean {
  return !nodeSelectedModelAddress(meta).modelKey || hasLegacyTurnaroundDefault(meta) || meta.pendingCharacterTurnaroundDefaults === true
}

/** Resolve the source frame against the actual model and mode after the wire is connected.
 * Keep nonstandard dimensions on the canvas only, never as an unsupported provider value. */
export function applyLinkedImageAspect(node: GenerationCanvasNode, option: ModelOption) {
  const meta = node.meta
  const ratio = readFiniteNumber(meta?.linkedImageAspectRatio)
  if (!ratio || !meta || meta.aspect_ratio_user_set === true || node.result?.url) return meta
  const controls = resolveRenderedControls(option, meta, node.kind === 'image', node.kind === 'video')
  const patch = modelAspectRatioPatch(controls, ratio)
  if (!Object.keys(patch).length) return meta
  return { ...meta, ...patch, aspect_ratio_user_set: true, linkedImageAspectRatio: undefined, pendingAspectRatio: undefined }
}

export function resolveComposerModelOption(node: GenerationCanvasNode, options: readonly ModelOption[], favorites: readonly string[]): ModelOption | null {
  const meta = node.meta || {}
  const address = nodeSelectedModelAddress(meta)
  if (!address.modelKey || hasLegacyTurnaroundDefault(meta)) {
    const candidates = meta.linkedImageAspectRatio ? options.filter(option => {
      const archetype = resolveArchetypeForOption(option)
      return !archetype || initialImageInputMode(archetype)
    }) : options
    return rememberedOption(meta.pendingGenerationChoice, candidates)
      ?? chooseDefaultModelOption(candidates, isImageLikeGenerationNodeKind(node.kind), isVideoLikeGenerationNodeKind(node.kind), favorites) ?? null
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
  return meta.pendingGenerationChoice ? { meta: applyGenerationChoice(node.kind, meta, patch.meta, option) } : patch
}
