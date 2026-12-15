import type { DynamicModelControl } from './controls/parameterControlModel'
import { defaultPatchForCatalogControl, isParameterControl } from './controls/parameterControlModel'
import { enforceVideoDurationControl } from './controls/videoDurationPolicy'
import { parameterGroup } from './groupedParameterModel'

export const markdownResolutionTiers = ['480p', '720p', '1080p'] as const

function matchesGroup(control: DynamicModelControl, group: 'resolution' | 'duration') {
  return isParameterControl(control)
    ? parameterGroup(control) === group
    : control.binding === (group === 'duration' ? 'durationSeconds' : 'resolution')
}

function choicePatch(control: DynamicModelControl, value: string | number | boolean) {
  return isParameterControl(control)
    ? { [control.key]: value }
    : defaultPatchForCatalogControl({ ...control, defaultValue: value })
}

function resolutionTier(value: unknown) {
  const match = String(value).trim().match(/^(\d+)\s*p?$/i)
  return match ? match[1] + 'p' : null
}

export function markdownResolutionPatch(controls: DynamicModelControl[], tier: string) {
  for (const control of controls.filter((item) => matchesGroup(item, 'resolution'))) {
    for (const option of control.options) {
      const value = typeof option === 'string' ? option : option.value
      const label = typeof option === 'string' ? option : option.label
      if ((resolutionTier(value) ?? resolutionTier(label)) === tier) return choicePatch(control, value)
    }
  }
  return null
}

export function titleDurationSeconds(title = '') {
  const matches = [...title.normalize('NFKC').matchAll(/(\d+(?:\.\d+)?|[零一二两三四五六七八九十百千万]+)\s*(?:秒钟?|seconds?\b|secs?\b|s\b)/gi)]
  if (matches.length !== 1) return null
  const token = matches[0][1].replace('两', '二')
  const digits = '零一二三四五六七八九'
  let seconds = Number(token)
  if (token.length === 1 && digits.includes(token)) seconds = digits.indexOf(token)
  const tens = token.match(/^([一二三四五六七八九]?)十([一二三四五六七八九]?)$/)
  if (tens) seconds = (tens[1] ? digits.indexOf(tens[1]) : 1) * 10 + (tens[2] ? digits.indexOf(tens[2]) : 0)
  return Number.isFinite(seconds) && seconds > 0 ? seconds : null
}

export function videoSecondsValue(value: unknown) {
  const match = String(value).trim().match(/^(\d+(?:\.\d+)?)\s*(?:s|secs?|seconds?|秒钟?)?$/i)
  return match && Number(match[1]) > 0 ? Number(match[1]) : null
}

export function videoDurationControl(controls: readonly DynamicModelControl[]) {
  return controls.find((item) => matchesGroup(item, 'duration'))
}

export function markdownDurationSetting(controls: readonly DynamicModelControl[], seconds: number) {
  const raw = videoDurationControl(controls)
  if (!raw) return null
  const control = isParameterControl(raw) ? enforceVideoDurationControl(raw) : raw
  if (isParameterControl(control) && control.type === 'number') {
    const step = control.step && control.step > 0 ? control.step : 1
    const origin = control.min ?? 0
    const maxSteps = Math.floor(((control.max ?? Infinity) - origin) / step + 1e-9)
    const steps = Math.min(maxSteps, Math.max(0, Math.round((seconds - origin) / step)))
    const applied = Number((origin + steps * step).toFixed(8))
    return { seconds: applied, patch: choicePatch(control, applied) }
  }
  let closest: { seconds: number; patch: Record<string, unknown> } | null = null
  for (const option of control.options) {
    const value = typeof option === 'string' ? option : option.value
    const label = typeof option === 'string' ? option : option.label
    const candidate = videoSecondsValue(value) ?? videoSecondsValue(label)
    if (candidate === null) continue
    if (!closest || Math.abs(candidate - seconds) < Math.abs(closest.seconds - seconds)) {
      closest = { seconds: candidate, patch: choicePatch(control, value) }
    }
  }
  return closest
}
