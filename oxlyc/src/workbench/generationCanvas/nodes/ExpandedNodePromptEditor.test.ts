import { describe, expect, it } from 'vitest'
import {
  expandedPromptSize,
  expandedPromptHorizontalWheelDelta,
  nextExpandedPromptFontScale,
  nextExpandedPromptReferenceDock,
  resizeExpandedPrompt,
} from './expandedPromptLayout'

describe('expandedPromptSize', () => {
  it('starts wide enough for both action labels but respects compact sizes and small canvases', () => {
    expect(expandedPromptSize('', 1200, 900)).toEqual({ width: 720, height: 320 })
    expect(expandedPromptSize('短提示词', 440, 300)).toEqual({ width: 374, height: 255 })
    expect(resizeExpandedPrompt({ width: 480, height: 260 }, 0, 0, 1200, 900)).toEqual({ width: 480, height: 260 })
  })

  it('grows with prompt content without exceeding 85% of the canvas', () => {
    const short = expandedPromptSize('雨夜出租屋', 1200, 900)
    const long = expandedPromptSize('镜头缓慢推进，人物站在窗边。\n'.repeat(120), 1200, 900)

    expect(long.width).toBeGreaterThanOrEqual(short.width)
    expect(long.height).toBeGreaterThan(short.height)
    expect(long.width).toBeLessThanOrEqual(1020)
    expect(long.height).toBeLessThanOrEqual(765)
  })

  it('lets long content use up to 85% without coupling the size to font zoom', () => {
    const prompt = '镜头缓慢推进，人物压低声音争执。'.repeat(160)
    expect(expandedPromptSize(prompt, 1600, 1000)).toEqual({ width: 1360, height: 850 })
  })

  it('still keeps margins on a small canvas', () => {
    expect(expandedPromptSize('很长的提示词'.repeat(500), 500, 400)).toEqual({ width: 425, height: 340 })
  })
})

describe('expanded prompt interaction sizing', () => {
  it('changes font scale with Ctrl+wheel steps and clamps both ends', () => {
    expect(nextExpandedPromptFontScale(1, -100)).toBe(1.1)
    expect(nextExpandedPromptFontScale(1, 100)).toBe(0.9)
    expect(nextExpandedPromptFontScale(2, -100)).toBe(2)
    expect(nextExpandedPromptFontScale(0.75, 100)).toBe(0.75)
  })

  it('resizes each axis independently and never exceeds 85% of the canvas', () => {
    expect(resizeExpandedPrompt({ width: 600, height: 300 }, 500, 20, 1000, 600)).toEqual({ width: 850, height: 320 })
    expect(resizeExpandedPrompt({ width: 600, height: 300 }, -200, -20, 1200, 900)).toEqual({ width: 480, height: 280 })
  })
})

describe('expanded prompt reference rail', () => {
  it('cycles through every dock edge and returns to the left', () => {
    expect(nextExpandedPromptReferenceDock('left')).toBe('bottom')
    expect(nextExpandedPromptReferenceDock('bottom')).toBe('right')
    expect(nextExpandedPromptReferenceDock('right')).toBe('top')
    expect(nextExpandedPromptReferenceDock('top')).toBe('left')
  })

  it('converts a vertical mouse wheel gesture into horizontal rail movement', () => {
    expect(expandedPromptHorizontalWheelDelta(0, 120)).toBe(120)
    expect(expandedPromptHorizontalWheelDelta(0, -80)).toBe(-80)
    expect(expandedPromptHorizontalWheelDelta(90, 20)).toBe(0)
  })
})
