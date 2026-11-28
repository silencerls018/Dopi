import { describe, expect, it } from 'vitest'
import { parameterEnabled, parameterGroup, parameterToggleValues } from './groupedParameterModel'
import { inlineParameterPresentation, rememberInlineParameterPresentation } from './inlineParameterPresentation'
import type { DynamicModelControl } from './controls/parameterControlModel'

describe('grouped node parameters', () => {
  it('preserves integer and boolean wire values for advanced switches', () => {
    const numeric: DynamicModelControl = { key: 'searchEnabled', label: 'Search', binding: 'parameter', type: 'select', defaultValue: 1, options: [{ value: 1, label: 'On' }, { value: 0, label: 'Off' }] }
    expect(parameterToggleValues(numeric)).toEqual({ on: '1', off: '0' })
    expect(parameterToggleValues({ ...numeric, type: 'boolean', options: [] })).toEqual({ on: 'true', off: 'false' })
    for (const value of ['false', '0', 'off']) expect(parameterEnabled(value)).toBe(false)
  })
  it('recognizes mode-specific ratio/duration and output audio without exposing network controls in the summary', () => {
    for (const key of ['ratio_t2v', 'ratio_auto', 'aspect_ratio']) expect(parameterGroup({ key })).toBe('ratio')
    expect(parameterGroup({ key: 'duration_auto' })).toBe('duration')
    expect(parameterGroup({ key: 'generate_audio' })).toBe('audio')
    for (const key of ['searchEnabled', 'autoCompliance', 'seed']) expect(parameterGroup({ key })).toBe('advanced')
  })
  it('reads real LibTV mode defaults and retains sound/count when inactive', () => {
    const base = { modelKey: 'star-video2.5', archetype: { id: 'libtv-seedance-25', modeId: 'multimodal' } }
    expect(inlineParameterPresentation({ kind: 'video', meta: base })).toMatchObject({ audio: true, nativeCount: '1', advanced: true })
    expect(inlineParameterPresentation({ kind: 'video', meta: { ...base, enableSound: 'off', count: 4 } })).toMatchObject({ audio: false, nativeCount: '4' })
  })
  it('keeps custom catalog settings in the dormant view without a catalog subscription', () => {
    const meta = { modelKey: 'custom-model', generate_audio: false }
    rememberInlineParameterPresentation(meta, [{ key: 'generate_audio', label: 'Audio', binding: 'parameter', type: 'boolean', options: [], defaultValue: true }], false)
    expect(inlineParameterPresentation({ kind: 'video', meta })).toMatchObject({ audio: false, advanced: false })
  })
})
