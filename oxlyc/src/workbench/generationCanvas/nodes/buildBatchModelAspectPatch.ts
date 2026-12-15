import { findModelOptionByIdentifier } from '../adapters/modelOptionsAdapter'
import { isImageLikeGenerationNodeKind, isVideoLikeGenerationNodeKind } from '../model/generationNodeKinds'
import { buildNodeModelChangePatch, type BuildNodeModelChangePatchInput } from './buildNodeModelChangePatch'
import { resolveRenderedControls } from './nodeModelArchetype'
import { modelAspectRatioPatch } from './controls/parameterControlModel'
import { buildAspectRatioNodePatch } from './nodeSizing'
import { parseAspectRatioValue } from './aspectRatio'
import { markdownDurationSetting, markdownResolutionPatch, titleDurationSeconds } from './markdownVideoSettings'

export function buildBatchModelAspectPatch(input: BuildNodeModelChangePatchInput, ratio: string, resolution = '') {
  const option = findModelOptionByIdentifier(input.modelOptions, input.value, input.vendor)
  if (!option) return null
  const { meta } = buildNodeModelChangePatch(input)
  const controls = resolveRenderedControls(
    option,
    meta,
    isImageLikeGenerationNodeKind(input.node.kind),
    isVideoLikeGenerationNodeKind(input.node.kind),
  )
  const aspect = modelAspectRatioPatch(controls, ratio)
  if (!Object.keys(aspect).length) return null
  const video = isVideoLikeGenerationNodeKind(input.node.kind)
  const resolutionPatch = video && resolution ? markdownResolutionPatch(controls, resolution) : {}
  if (!resolutionPatch) return null
  const requested = video ? titleDurationSeconds(input.node.title) : null
  const duration = requested === null ? null : markdownDurationSetting(controls, requested)
  const patch = buildAspectRatioNodePatch(
    input.node,
    { ...meta, ...aspect, ...resolutionPatch, ...duration?.patch, aspect_ratio_user_set: true, pendingAspectRatio: undefined },
    parseAspectRatioValue(ratio),
    'bottom',
  )
  return {
    patch,
    durationAdjustment: requested !== null && duration?.seconds !== requested
      ? { requested, applied: duration?.seconds ?? null }
      : null,
  }
}
