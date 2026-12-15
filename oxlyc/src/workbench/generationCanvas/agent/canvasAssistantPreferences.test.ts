import { describe, expect, it } from 'vitest'
import { canvasAssistantPreferenceKey, normalizeCanvasAssistantPreferences } from './canvasAssistantPreferences'

describe('canvas assistant selections', () => {
  it('keeps context per agent and model and rejects malformed persisted values', () => {
    expect(normalizeCanvasAssistantPreferences({ contextsByAgent: { workbuddy: { same: 300_000, bad: '1M', broken: -1 }, qoder: { same: 1_000_000 }, other: { same: 600_000 } } }).contextsByAgent)
      .toEqual({ workbuddy: { same: 300_000 }, qoder: { same: 1_000_000 } })
  })
  it('separates project and canvas scopes without delimiter collisions', () => {
    const keys = [canvasAssistantPreferenceKey('a:b', 'c'), canvasAssistantPreferenceKey('a', 'b:c'),
      canvasAssistantPreferenceKey('project-a', 'canvas'), canvasAssistantPreferenceKey('project-b', 'canvas')]
    expect(new Set(keys).size).toBe(keys.length)
  })
  it('recovers malformed preferences and preserves explicit native choices', () => {
    expect(normalizeCanvasAssistantPreferences(null)).toEqual({ mode: 'hermes', agent: 'codex', modelsByAgent: {}, effortsByAgent: {}, contextsByAgent: {} })
    expect(normalizeCanvasAssistantPreferences({ mode: 'native', model: 'account-model', skillIds: ['one', null, 'one', 'two', ''] }))
      .toEqual({ mode: 'native', agent: 'codex', modelsByAgent: { codex: 'account-model' }, effortsByAgent: {}, contextsByAgent: {} })
  })
  it('keeps each native agent model but never restores the old persistent Skill selection', () => {
    expect(normalizeCanvasAssistantPreferences({ mode: 'native', agent: 'workbuddy', model: 'legacy-codex',
      modelsByAgent: { codex: 'codex-new', workbuddy: 'hy4', unknown: 'unavailable' }, skillIds: ['uploaded-skill'] }))
      .toEqual({ mode: 'native', agent: 'workbuddy', modelsByAgent: { codex: 'codex-new', workbuddy: 'hy4' }, effortsByAgent: {}, contextsByAgent: {} })
    expect(normalizeCanvasAssistantPreferences({ agent: 'unknown', model: 'legacy-codex' }))
      .toEqual({ mode: 'hermes', agent: 'codex', modelsByAgent: { codex: 'legacy-codex' }, effortsByAgent: {}, contextsByAgent: {} })
  })
  it('remembers reasoning per agent and model without importing malformed or unrelated settings', () => {
    expect(normalizeCanvasAssistantPreferences({ effortsByAgent: {
      codex: { same: 'medium', another: 'low', invalid: 7 }, workbuddy: { same: 'high' }, unknown: { same: 'low' },
    } }).effortsByAgent).toEqual({ codex: { same: 'medium', another: 'low' }, workbuddy: { same: 'high' } })
    expect(normalizeCanvasAssistantPreferences({ effortsByAgent: { codex: ['low'], workbuddy: null } }).effortsByAgent).toEqual({})
  })
  it.each(['qoder', 'gemini', 'doubao', 'doubaocli', 'trae', 'minimax', 'traedesktop', 'zcode'])('restores %s independently without moving legacy Codex preferences', agent => {
    expect(normalizeCanvasAssistantPreferences({ mode: 'native', agent, model: 'old-codex', skillIds: ['old-skill'],
      modelsByAgent: { [agent]: 'current' }, effortsByAgent: { [agent]: { current: 'high' } }, contextsByAgent: {} }))
      .toEqual({ mode: 'native', agent, modelsByAgent: { codex: 'old-codex', [agent]: 'current' }, effortsByAgent: { [agent]: { current: 'high' } }, contextsByAgent: {} })
  })
})
