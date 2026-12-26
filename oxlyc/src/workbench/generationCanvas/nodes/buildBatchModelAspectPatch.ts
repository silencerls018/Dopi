import { IMAGE_PORTRAIT_RATIOS } from '../../../../electron/shared/imagePortraitRatios'
import type { ModelOption } from '../../../config/models'
import { findModelOptionByIdentifier } from '../adapters/modelOptionsAdapter'
import { isImageLikeGenerationNodeKind, isVideoLikeGenerationNodeKind } from '../model/generationNodeKinds'
import { buildNodeModelChangePatch, type BuildNodeModelChangePatchInput } from './buildNodeModelChangePatch'
import { resolveRenderedControls } from './nodeModelArchetype'
import { modelAspectRatioPatch } from './controls/parameterControlModel'
import { buildAspectRatioNodePatch } from './nodeSizing'
import { parseAspectRatioValue } from './aspectRatio'
import { markdownDurationSetting, markdownResolutionPatch, titleDurationSeconds } from './markdownVideoSettings'

const markdownRatios = ['16:9', '9:16', '21:9', '1:1', '4:3', '3:4']

/** Keep the original video menu and only add portrait choices the image picker can apply. */
export function markdownBatchAspectSettings(kind: 'image' | 'video', model: ModelOption | undefined, saved: unknown) {
  if (kind === 'video' || !model) {
    return { options: markdownRatios, value: markdownRatios.find(ratio => ratio === saved) ?? markdownRatios[0] }
  }
  const controls = resolveRenderedControls(model, {}, true, false)
  const supported = [...markdownRatios, ...IMAGE_PORTRAIT_RATIOS].filter(ratio =>
    Object.keys(modelAspectRatioPatch(controls, ratio)).length > 0)
  const options = [...markdownRatios, ...IMAGE_PORTRAIT_RATIOS.filter(ratio => supported.includes(ratio))]
  // A previous model's saved choice must not survive invisibly behind the select's first item.
  const value = supported.find(ratio => ratio === saved) ?? supported[0] ?? options[0]
  return { options, value, supported }
}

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
