import { describe, expect, it } from 'vitest'
import { ROLE_API_PRESETS } from './roleApiPresets'

describe('role API presets', () => {
  it('includes the major vendors requested by the user (DeepSeek & Qwen)', () => {
    const ids = ROLE_API_PRESETS.map((p) => p.id)
    expect(ids).toContain('deepseek')
    expect(ids).toContain('dashscope') // 千问 · 阿里百炼
  })

  it('each preset has a non-empty model and a key console link', () => {
    for (const preset of ROLE_API_PRESETS) {
      expect(preset.labelKey, preset.id).toMatch(/^settings\.roles\.apiPresets\./)
      expect(preset.model, preset.id).toBeTruthy()
      expect(preset.keyUrl, preset.id).toMatch(/^https?:\/\//)
    }
  })

  it('anthropic presets may leave baseUrl empty (hosted default); others require a valid URL', () => {
    for (const preset of ROLE_API_PRESETS) {
      if (preset.apiType === 'anthropic') continue
      expect(preset.baseUrl, preset.id).toMatch(/^https?:\/\//)
    }
  })

  it('preset ids are unique', () => {
    const ids = ROLE_API_PRESETS.map((p) => p.id)
    expect(new Set(ids).size).toBe(ids.length)
  })
})
