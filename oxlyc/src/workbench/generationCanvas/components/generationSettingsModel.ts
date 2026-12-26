import type { ModelOption } from '../../../config/models'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import type { ModelArchetype } from '../../../config/modelArchetypes'
import { resolveRenderedControls } from '../nodes/nodeModelArchetype'
import {
  normalizeAspectRatioToWH,
} from '../nodes/aspectRatio'
import {
  defaultPatchForCatalogControl, defaultPatchForControls, isParameterControl, manualAspectPatch, parseControlInput,
  optionValue, type DynamicModelControl,
} from '../nodes/controls/parameterControlModel'
import { markdownDurationSetting, videoDurationControl, videoSecondsValue } from '../nodes/markdownVideoSettings'
import { parameterGroup, parameterLabel } from '../nodes/groupedParameterModel'
import { applyVideoDurationFromTitle, videoOptionForDuration } from '../nodes/videoDurationFromTitle'

/**
 * 这个档案有没有「多参考」模式（等价于全能参考）。
 *
 * 判据：① 历史档案的**名字**判据（全能参考 / omni / multimodal）；
 *      ② 档案**显式声明** omniLike（如 6home：模式叫「参考生视频」，名字对不上，
 *         但它有 30 张参考图 + 10 段自定义音频的数组槽，是吃参考的模型）。
 *
 * 为什么不改成「有 image_ref 数组槽就算」：那会**波及所有**多图档案（Kling/Sora/…），
 * 属于通用行为变更。改成档案自己声明，其余档案行为一字不变。
 */
export function hasOmniLikeMode(archetype: ModelArchetype): boolean {
  if (archetype.omniLike === true) return true;
  return archetype.modes.some(
    (choice) =>
      choice.vendorTerm === '全能参考' ||
      choice.id === 'omni' ||
      choice.id === 'multimodal',
  )
}

/** Keep one quantity choice; provider batching must not multiply repeated runs. */
export function generationQuantityPolicy(controls: DynamicModelControl[]) {
  const control = controls.find(item => item.key === 'count' || item.key === 'n')
  const canGenerateOne = !control || (isParameterControl(control)
    ? control.type === 'number' ? (control.min ?? 1) <= 1 : control.options.some(option => Number(option.value) === 1)
    : control.options.some(option => Number(optionValue(option)) === 1))
  return { control, usesVariantCount: canGenerateOne }
}

export function generationControlPatch(control: DynamicModelControl, value: string): Record<string, unknown> {
  const patch = isParameterControl(control)
    ? { [control.key]: parseControlInput(control, value) }
    : defaultPatchForCatalogControl({ ...control, defaultValue: value })
  Object.assign(patch, manualAspectPatch(control, patch[control.key]))
  return patch
}

/** Copy only model choices and scalar parameters, never prompts/results/reference URLs. */
export function extractGenerationSettings(node: GenerationCanvasNode, option: ModelOption): Record<string, unknown> {
  const meta = node.meta || {}
  const controls = resolveRenderedControls(option, meta, node.kind === 'image', node.kind === 'video')
  const defaults = defaultPatchForControls(controls)
  const keys = new Set([
    ...Object.keys(defaults), ...controls.map(control => control.key),
    'modelKey', 'modelAlias', 'modelVendor', 'vendor', 'modelLabel', 'archetype', 'nativeMedia',
    'videoModel', 'videoModelVendor', 'imageModel', 'imageModelVendor',
    'aspect_ratio', 'aspect_ratio_user_set', 'pendingAspectRatio', 'imageRatioGuide', 'generationVariantCount',
    'videoDurationFromTitle',
  ])
  const result: Record<string, unknown> = { ...defaults }
  for (const key of keys) if (meta[key] !== undefined) result[key] = meta[key]
  if (!result.pendingAspectRatio && normalizeAspectRatioToWH(result.aspect_ratio)) result.aspect_ratio_user_set = true
  const quantity = generationQuantityPolicy(controls)
  if (quantity.control) {
    if (quantity.usesVariantCount) Object.assign(result, generationControlPatch(quantity.control, '1'))
    else result.generationVariantCount = 1
  }
  return result
}

/** Apply a canvas's video choices while keeping an untimed node's current duration. */
export function applyCanvasVideoSettings(
  node: GenerationCanvasNode,
  meta: Record<string, unknown>,
  selected: ModelOption,
  options: readonly ModelOption[],
) {
  const next = { ...meta, videoDurationFromTitle: meta.videoDurationFromTitle !== false }
  const fromTitle = applyVideoDurationFromTitle(node, next, selected)
  if (fromTitle !== next || !next.videoDurationFromTitle) return fromTitle

  const controls = resolveRenderedControls(selected, next, false, true)
  const control = videoDurationControl(controls)
  if (!control) return next
  const previous = node.meta ?? {}
  const previousControls = resolveRenderedControls(videoOptionForDuration(previous, options), previous, false, true)
  const previousControl = videoDurationControl(previousControls)
  const stored = previous[control.key]
  if (stored === null && isParameterControl(control) && control.optional) return { ...next, [control.key]: null }
  if (stored !== undefined && control.options.some(option => String(typeof option === 'string' ? option : option.value) === String(stored)))
    return { ...next, ...generationControlPatch(control, String(stored)) }
  const previousSeconds = previousControl ? videoSecondsValue(parameterLabel(previousControl, previous)) : null
  const alias = Object.entries(previous).find(([key, value]) => parameterGroup({ key }) === 'duration' && videoSecondsValue(value) !== null)
  const fallback = videoSecondsValue(stored) ?? (previousControl && previous[previousControl.key] !== undefined ? previousSeconds : null)
    ?? videoSecondsValue(alias?.[1]) ?? previousSeconds
  if (fallback === null) return next
  if (isParameterControl(control) && control.type === 'number') return { ...next, [control.key]: fallback }
  const setting = markdownDurationSetting(controls, fallback)
  return setting?.seconds === fallback ? { ...next, ...setting.patch } : next
}
