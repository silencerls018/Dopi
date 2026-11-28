import type { ModelOption } from '../../../config/models'
import { parseAspectRatioValue } from '../nodes/aspectRatio'
import { defaultPatchForCatalogControl, isParameterControl, type DynamicModelControl } from '../nodes/controls/parameterControlModel'
import { parameterGroup } from '../nodes/groupedParameterModel'
import { resolveRenderedControls } from '../nodes/nodeModelArchetype'

// Some providers expose pixel dimensions or named portrait sizes in the ratio picker.
function portraitScore(text: string): number {
  const pixels = text.match(/^(\d+)\s*[x×*]\s*(\d+)$/i)
  if (pixels) return Number(pixels[1]) * 16 === Number(pixels[2]) * 9 ? Number(pixels[2]) : 0
  return parseAspectRatioValue(text) === 9 / 16 ? 1 : 0
}

function resolutionScore(text: string): number {
  const tier = text.match(/^(\d+(?:\.\d+)?)\s*(k|p|px)?$/i)
  if (!tier || (!tier[2] && Number(tier[1]) < 128)) return 0
  return Number(tier[1]) * (tier[2]?.toLowerCase() === 'k' ? 1024 : 1)
}

function qualityScore(text: string): number {
  if (/^(high|高|高画质|高质量|高品质)$/i.test(text)) return 2
  return /^(hd|pro|ultra|max|xhigh|高清|专业)$/i.test(text) ? 1 : 0
}

function turnaroundChoice(control: DynamicModelControl) {
  const group = parameterGroup(control)
  const isSize = group === 'ratio' || control.binding === 'aspectRatio' || control.binding === 'imageSize'
  const isResolution = group === 'resolution' || /resolution|quality/i.test(control.key) || control.binding === 'resolution'
  if (!isSize && !isResolution) return
  let best: string | number | boolean | undefined
  let bestScore = 0
  for (const option of control.options) {
    const value = typeof option === 'string' ? option : option.value
    const label = typeof option === 'string' ? option : option.label
    const texts = [String(value).trim(), label.trim()]
    // A size selector can encode either a ratio, a fixed pixel box, or a resolution tier.
    const score = Math.max(...texts.map(text =>
      portraitScore(text) || resolutionScore(text) || (isResolution ? qualityScore(text) : 0)))
    if (score > bestScore) {
      best = value
      bestScore = score
    }
  }
  return best
}

/** Apply once after the actual model and its reference-image mode are known. */
export function applyCharacterTurnaroundDefaults(meta: Record<string, unknown>, option: ModelOption | null) {
  if (meta.pendingCharacterTurnaroundDefaults !== true || !option) return meta
  const next = { ...meta, aspect_ratio: '9:16', aspect_ratio_user_set: true } as Record<string, unknown>
  delete next.pendingCharacterTurnaroundDefaults
  for (const control of resolveRenderedControls(option, meta, true, false)) {
    const value = turnaroundChoice(control)
    if (value === undefined) {
      // The canvas already stores the portrait dimensions. Let an incompatible ratio picker use its own default.
      if (control.key === 'aspect_ratio' && control.options.length) delete next.aspect_ratio
      continue
    }
    Object.assign(next, isParameterControl(control)
      ? { [control.key]: value }
      : defaultPatchForCatalogControl({ ...control, defaultValue: value }))
  }
  return next
}
