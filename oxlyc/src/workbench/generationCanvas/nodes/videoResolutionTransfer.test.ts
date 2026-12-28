import { describe, expect, it } from 'vitest'
import type { DynamicModelControl, DynamicParameterControl } from './controls/parameterControlModel'
import { matchVideoResolution, readVideoResolution } from './videoResolutionTransfer'

function select(key: string, values: string[], defaultValue?: string): DynamicParameterControl {
  return { key, label: key, binding: 'parameter', type: 'select', options: values.map(value => ({ value, label: value })), defaultValue }
}

describe('video model resolution transfer', () => {
  it('reads the displayed value including defaults and preserves a compatible selection independently of the next default', () => {
    const previous = [select('resolution', ['480p', '720p', '1080p'], '720p')]
    const next = [select('video_resolution', ['720P', '1080P'], '720P')]
    expect(readVideoResolution(previous, {})).toBe('720p')
    const selected = readVideoResolution(previous, { resolution: '1080p' })
    expect(matchVideoResolution(next, selected!)).toEqual({ patch: { video_resolution: '1080P' }, value: '1080P', exact: true })
  })

  it('allows different wire formats and numeric IDs without sending the label', () => {
    const source = select('native_resolution', [])
    source.options = [{ value: 'pro', label: '1080p' }]
    const target = select('quality', [])
    target.options = [{ value: 2, label: '720P' }, { value: 3, label: '1080P' }]
    expect(readVideoResolution([source], { native_resolution: 'pro' })).toBe('1080p')
    expect(matchVideoResolution([target], '1080p')).toEqual({ patch: { quality: 3 }, value: '1080P', exact: true })
    expect(readVideoResolution([target], { quality: 2 })).toBe('720P')
  })

  it('writes all catalog aliases and compares 4K with 2160p as equal', () => {
    const catalog: DynamicModelControl = {
      key: 'output_quality', label: '分辨率', binding: 'resolution',
      options: ['720p', { value: 'uhd', label: '2160p' }], defaultValue: '720p',
    }
    expect(matchVideoResolution([catalog], '4K')).toEqual({
      patch: { output_quality: 'uhd', resolution: 'uhd', videoResolution: 'uhd' }, value: '2160p', exact: true,
    })
    expect(readVideoResolution([catalog], { output_quality: 'uhd' })).toBe('2160p')
    expect(matchVideoResolution([select('resolution', ['4k'])], '2160P')?.exact).toBe(true)
  })

  it('uses only advertised tiers and chooses the lower one on a tie', () => {
    const controls = [select('outputResolution', ['1080p', '720p', 'auto'], '1080p')]
    expect(matchVideoResolution(controls, '900p')).toEqual({ patch: { outputResolution: '720p' }, value: '720p', exact: false })
    expect(matchVideoResolution(controls, '4K')?.value).toBe('1080p')
    expect(matchVideoResolution(controls, '480p')?.value).toBe('720p')
    expect(matchVideoResolution(controls, '720')?.exact).toBe(true)
  })

  it('keeps independent quality presets and ratio fields separate from output resolution', () => {
    const controls = [select('quality', ['high', 'standard']), select('size', ['9:16', '16:9']), select('output_resolution', ['720p', '1080p'])]
    expect(readVideoResolution(controls, { quality: 'high', output_resolution: '1080p' })).toBe('1080p')
    expect(matchVideoResolution(controls, '1080p')?.patch).toEqual({ output_resolution: '1080p' })
    expect(matchVideoResolution([select('size', ['720p', '1080p'])], '1080p')?.patch).toEqual({ size: '1080p' })
  })

  it('does not invent a conversion for opaque quality levels, empty selections, or unrelated controls', () => {
    const opaque = [select('quality', ['standard', 'high'])]
    expect(matchVideoResolution(opaque, '720p')).toBeNull()
    expect(matchVideoResolution(opaque, 'high')?.exact).toBe(true)
    expect(matchVideoResolution([select('resolution', ['720p'])], 'auto')).toBeNull()
    expect(matchVideoResolution([select('resolution', [])], '1080p')).toBeNull()
    expect(matchVideoResolution([select('size', ['16:9', '9:16'])], '720p')).toBeNull()
    expect(readVideoResolution([select('size', ['16:9'])], { resolution: '720p' })).toBeUndefined()
    expect(readVideoResolution([{ ...select('resolution', ['720p']), optional: true }], {})).toBeUndefined()
    expect(readVideoResolution([], { videoResolution: '720p' })).toBe('720p')
    expect(readVideoResolution([], { videoSize: '9:16' })).toBeUndefined()
  })
})
