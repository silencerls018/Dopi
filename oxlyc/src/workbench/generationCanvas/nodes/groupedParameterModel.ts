import type { DynamicModelControl } from './controls/parameterControlModel'
import { catalogControlInitialValue, controlInitialValue, isParameterControl } from './controls/parameterControlModel'

export type ParameterGroup = 'ratio' | 'background' | 'resolution' | 'duration' | 'audio' | 'count' | 'advanced'
export function parameterGroup(control: Pick<DynamicModelControl, 'key'>): ParameterGroup {
  const key = control.key.replace(/^(?:native_|codex_prompt_)/, '').replace(/[-_]/g, '').toLowerCase()
  if (control.key === 'native_size') return 'resolution'
  if (control.key === 'native_background') return 'background'
  if (/^(aspectratio|aspect|ratio.*|size|imagesize|videosize)$/.test(key)) return 'ratio'
  if (/^(resolution|videoresolution|outputresolution|quality)$/.test(key)) return 'resolution'
  if (/^(duration.*|seconds|videoduration|length|cliplength)$/.test(key)) return 'duration'
  if (/^(enablesound|generateaudio|generateaudioflag|audio|sound|soundenabled|audioenabled|withaudio)$/.test(key)) return 'audio'
  if (/^(count|n|numoutputs|numimages|batchsize|numberofimages)$/.test(key)) return 'count'
  return 'advanced'
}
export const parameterGroupOrder: ParameterGroup[] = ['ratio', 'background', 'resolution', 'duration', 'audio', 'count', 'advanced']
export function parameterValue(control: DynamicModelControl, meta: Record<string, unknown>): string {
  return isParameterControl(control) ? controlInitialValue(control, meta) : catalogControlInitialValue(control, meta)
}
export function parameterLabel(control: DynamicModelControl, meta: Record<string, unknown>): string {
  const value = parameterValue(control, meta)
  if (control.key === 'native_resolution' && !value) return ''
  const option = control.options.find(option => String(typeof option === 'string' ? option : option.value) === value)
  const label = option ? typeof option === 'string' ? option : option.label : value
  return parameterGroup(control) === 'duration' && /^\d+(\.\d+)?$/.test(label) ? `${label}s` : label
}
export function parameterEnabled(value: string): boolean {
  return ['true', '1', 'on', 'yes', 'enabled'].includes(value.toLowerCase())
}
export function parameterToggleValues(control: DynamicModelControl): { on: string; off: string } | null {
  if (isParameterControl(control) && control.type === 'boolean') return { on: 'true', off: 'false' }
  const values = control.options.map(option => String(typeof option === 'string' ? option : option.value))
  for (const [on, off] of [['on', 'off'], ['1', '0'], ['true', 'false']]) {
    if (values.length === 2 && values.includes(on) && values.includes(off)) return { on, off }
  }
  return null
}
