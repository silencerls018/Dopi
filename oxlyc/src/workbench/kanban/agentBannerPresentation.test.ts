import { describe, expect, it } from 'vitest'
import { formatTokens, isAnimatedWork, visualState } from './agentBannerPresentation'

describe('crew banner presentation', () => {
  it('does not animate a running board task whose execution has failed', () => {
    const state = visualState({ status: 'working', diagnostic: { phase: 'error' } })
    expect(state).toBe('error')
    expect(isAnimatedWork(state)).toBe(false)
  })
  it.each([[0, '0K'], [1, '<0.1K'], [99, '<0.1K'], [100, '0.1K'], [999, '1K'], [12400, '12.4K'], [999999, '1M'], [123456789, '123.5M'], [999999999, '1B'], [-1, '0K'], [NaN, '0K'], [Infinity, '0K']])('formats %s as %s', (value, expected) => {
    expect(formatTokens(value as number)).toBe(expected)
  })
  it('animates task, A2A, and other-project work, but never idle, errors, completion, or offline agents', () => {
    expect(isAnimatedWork(visualState({ status: 'working', diagnostic: { phase: 'thinking' } }))).toBe(true)
    expect(isAnimatedWork(visualState({ status: 'idle', activity: 'a2a' }))).toBe(true)
    expect(isAnimatedWork(visualState({ status: 'working', projectScope: 'other' }))).toBe(true)
    for (const item of [{ status: 'idle' }, { status: 'blocked' }, { status: 'done' }, { status: 'working', connectivity: 'offline' }]) {
      expect(isAnimatedWork(visualState(item))).toBe(false)
    }
  })
})
