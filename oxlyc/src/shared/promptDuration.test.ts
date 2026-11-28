import { describe, expect, it } from 'vitest'
import { promptTargetDurationSeconds, promptVariantKey, selectedPromptVariant, promptVariantKeys } from './promptDuration'

describe('single selected prompt duration', () => {
  it('defaults to 30 seconds and accepts a positive integer custom target', () => {
    expect(promptVariantKey()).toBe('30s')
    expect(promptVariantKey(45)).toBe('45s')
    for (const value of [0, -1, 15.5, '15', Infinity, Number.MAX_SAFE_INTEGER + 1]) expect(promptTargetDurationSeconds(value)).toBeNull()
  })
  it('recovers historical single keys without accepting multiple current variants', () => {
    expect(selectedPromptVariant({ variants: { '15s': [] } })).toEqual({ key: '15s', targetDurationSeconds: 15 })
    expect(selectedPromptVariant({ target_duration_seconds: 45, variants: { '45s': [] } })?.key).toBe('45s')
    expect(selectedPromptVariant({ target_duration_seconds: 15, variants: { '30s': [] } })).toBeNull()
    expect(selectedPromptVariant({ variants: { '15s': [], '30s': [] } })).toBeNull()
    expect(promptVariantKeys({ '30s': [], '15s': [] })).toEqual(['15s', '30s'])
    expect(promptVariantKeys({ '15.5s': [] })).toEqual([])
  })
})
