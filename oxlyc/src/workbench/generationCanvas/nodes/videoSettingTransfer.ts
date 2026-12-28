import type { ModelOption } from '../../../config/models'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { parseAspectRatioValue } from './aspectRatio'
import {
  aspectControlChoice, isAspectControl, modelAspectRatioPatch, videoAspectDefaultPatch, VIDEO_DURATION_KEYS, type DynamicModelControl,
} from './controls/parameterControlModel'
import { parameterValue } from './groupedParameterModel'
import { markdownDurationSetting, titleDurationSeconds, videoDurationControl, videoSecondsValue } from './markdownVideoSettings'
import { resolveRenderedControls } from './nodeModelArchetype'
import { matchVideoResolution, readVideoResolution } from './videoResolutionTransfer'

type Meta = Record<string, unknown>
export type VideoAdjustment = {
  field: 'duration' | 'resolution' | 'aspect'
  from: string
  to?: string
}

function durationSeconds(controls: readonly DynamicModelControl[], meta: Meta, scripted?: number) {
  const control = videoDurationControl(controls)
  if (!control || meta[control.key] === undefined) {
    for (const key of VIDEO_DURATION_KEYS) {
      const stored = videoSecondsValue(meta[key])
      if (stored != null) return stored
    }
    if (scripted !== undefined) return scripted
  }
  const value = control && parameterValue(control, meta)
  const option = control?.options.find(item => typeof item !== 'string' && String(item.value) === value)
  return videoSecondsValue(value) ?? videoSecondsValue(typeof option === 'object' ? option.label : undefined)
}

// Compare proportional changes so landscape and portrait behave symmetrically.
// When a square has two equally close options, use the reference orientation.
function closestAspect(controls: readonly DynamicModelControl[], preferred: string, orientation: string) {
  const target = parseAspectRatioValue(preferred)
  if (!target) return undefined
  let closest: string | undefined
  let distance = Infinity
  for (const control of controls.filter(isAspectControl)) {
    for (const option of control.options) {
      const ratio = aspectControlChoice(control, typeof option === 'string' ? option : option.value)
      const value = parseAspectRatioValue(ratio)
      if (!ratio || !value) continue
      const delta = Math.abs(Math.log(value / target))
      if (delta < distance - 1e-8 || (Math.abs(delta - distance) < 1e-8 && ratio === orientation)) {
        distance = delta
        closest = ratio
      }
    }
  }
  return closest
}

/** Run after resolving references and variants. Only transfer values via the target model's controls. */
export function transferVideoSettings(input: {
  node: GenerationCanvasNode
  previousControls: readonly DynamicModelControl[]
  nextMeta: Meta
  option: ModelOption
  preferred?: string | null
  orientation: '16:9' | '9:16'
  scriptedSeconds?: number
}) {
  const { node, previousControls, option, preferred, orientation } = input
  const previous = node.meta || {}
  const meta = { ...input.nextMeta }
  const controls = resolveRenderedControls(option, meta, false, true)
  const adjustments: VideoAdjustment[] = []

  const title = previous.videoDurationFromTitle === true ? titleDurationSeconds(node.title) : null
  const seconds = title ?? durationSeconds(previousControls, previous, input.scriptedSeconds)
  if (seconds != null) {
    const duration = markdownDurationSetting(controls, seconds)
    if (duration) Object.assign(meta, duration.patch)
    if (duration?.seconds !== seconds) {
      adjustments.push({ field: 'duration', from: String(seconds), to: duration?.seconds.toString() })
    }
  }

  const requested = readVideoResolution(previousControls, previous)
  if (requested) {
    const resolution = matchVideoResolution(controls, requested)
    if (resolution) Object.assign(meta, resolution.patch)
    if (!resolution?.exact) {
      const actual = resolution?.value ?? readVideoResolution(controls, meta)
      if (actual !== requested) adjustments.push({ field: 'resolution', from: requested, to: actual })
    }
  }

  if (preferred) {
    const exact = modelAspectRatioPatch(controls, parseAspectRatioValue(preferred) ?? preferred)
    if (Object.keys(exact).length) {
      Object.assign(meta, exact, { aspect_ratio_user_set: true })
      delete meta.pendingAspectRatio
    } else {
      const closest = closestAspect(controls, preferred, orientation)
      Object.assign(meta, closest ? modelAspectRatioPatch(controls, closest) : videoAspectDefaultPatch(controls, orientation))
      if (preferred !== 'auto') meta.pendingAspectRatio = preferred
      delete meta.aspect_ratio_user_set
      const active = controls.find(isAspectControl)
      const actual = closest ?? (active ? aspectControlChoice(active, parameterValue(active, meta)) : undefined)
      if (actual !== preferred) adjustments.push({ field: 'aspect', from: preferred, to: actual || undefined })
    }
  }
  return { meta, adjustments }
}
