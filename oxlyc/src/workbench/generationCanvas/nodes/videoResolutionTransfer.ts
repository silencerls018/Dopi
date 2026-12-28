import { defaultPatchForCatalogControl, isAspectControl, isParameterControl, VIDEO_RESOLUTION_KEYS, type DynamicModelControl } from './controls/parameterControlModel'
import { parameterGroup, parameterValue } from './groupedParameterModel'

// Only compare explicit video resolution tiers. Provider IDs and quality
// presets such as "pro" do not have a universal ordering.
function tier(value: string): number | undefined {
  const text = value.trim().toLowerCase()
  const pixels = text.match(/^(\d{3,4})\s*p?$/) ?? text.match(/\b(\d{3,4})\s*p\b/)
  if (pixels) return Number(pixels[1])
  const k = text.match(/\b(2|4|8)\s*k\b/)
  if (k) return k[1] === '2' ? 1440 : k[1] === '4' ? 2160 : 4320
  return undefined
}

function describe(option: DynamicModelControl['options'][number]) {
  const { value, label } = typeof option === 'string' ? { value: option, label: option } : option
  const wire = String(value).trim()
  const display = label.trim() || wire
  const labelTier = tier(display)
  const pixels = labelTier ?? tier(wire)
  return { value, wire, pixels, display: labelTier === undefined && pixels !== undefined ? wire : display }
}

function resolutionControl(controls: readonly DynamicModelControl[]) {
  // A model may offer a separate "quality" preset alongside its resolution.
  const direct = controls.find(control => isParameterControl(control)
    ? parameterGroup(control) === 'resolution' && /resolution/i.test(control.key)
    : control.binding === 'resolution')
  if (direct) return direct
  return controls.find(control => {
    if (!isParameterControl(control) || isAspectControl(control)) return false
    if (parameterGroup(control) === 'resolution') return true
    // A few protocols also use "size" for explicit tiers.
    return control.key === 'size' && control.options.some(option => describe(option).pixels !== undefined)
  })
}

export function readVideoResolution(
  controls: readonly DynamicModelControl[],
  meta: Record<string, unknown>,
): string | undefined {
  const control = resolutionControl(controls)
  if (!control) {
    // A disconnected provider can leave a resolution on an otherwise bare node.
    if (controls.length) return undefined
    for (const key of [...VIDEO_RESOLUTION_KEYS, 'quality']) {
      const stored = String(meta[key] ?? '').trim()
      if (tier(stored)) return stored
    }
    return undefined
  }
  const alias = meta[control.key] === undefined ? VIDEO_RESOLUTION_KEYS.find(key => meta[key] != null) : undefined
  const value = (alias ? String(meta[alias]) : parameterValue(control, meta)).trim()
  if (!value) return undefined
  return control.options.map(describe).find(item => item.wire === value)?.display ?? value
}

export function matchVideoResolution(controls: readonly DynamicModelControl[], requested: string) {
  const control = resolutionControl(controls)
  const target = requested.trim().toLowerCase()
  if (!control || !target) return null
  const options = control.options.map(describe)
  const wanted = tier(target)
  let match = options.find(item => item.wire.toLowerCase() === target || item.display.toLowerCase() === target)
  if (!match && wanted !== undefined) {
    let distance = Infinity
    for (const item of options) {
      if (item.pixels === undefined) continue
      const gap = Math.abs(item.pixels - wanted)
      if (gap < distance || (gap === distance && item.pixels < wanted)) {
        match = item
        distance = gap
      }
    }
  }
  if (!match) return null
  const patch = isParameterControl(control)
    ? { [control.key]: match.value }
    : defaultPatchForCatalogControl({ ...control, defaultValue: match.value })
  return { patch, value: match.display, exact: match.pixels === wanted }
}
