import { describe, expect, it } from 'vitest'
import type { GenerationCanvasNode } from '../../model/generationCanvasTypes'
import { paletteHint, reactionToNode, spottedBeats, visitBeats } from './petCritic'

const picture: GenerationCanvasNode = {
  id: 'pic', kind: 'image', position: { x: 0, y: 0 }, title: 'scene', status: 'success',
  result: { id: 'r', type: 'image', createdAt: 10 },
}

describe('node visits', () => {
  it('ignores transparent pixels and only describes a clear palette', () => {
    expect(paletteHint(new Uint8ClampedArray([255, 30, 0, 0]))).toBeUndefined()
    expect(paletteHint(new Uint8ClampedArray([10, 22, 200, 255]))).toBe('blue')
    expect(paletteHint(new Uint8ClampedArray([176, 125, 93, 255]))).toBe('warm')
    expect(paletteHint(new Uint8ClampedArray([44, 156, 30, 255]))).toBe('green')
    expect(paletteHint(new Uint8ClampedArray([222, 223, 225, 255]))).toBe('mono')
    expect(reactionToNode(picture, 'drop', 1, 'blue')[1].line?.[0]).toContain('蓝')
  })

  it('varies by visit and uses actual video length', () => {
    const video = { ...picture, result: { id: 'v', type: 'video' as const, durationSeconds: 4, createdAt: 20 } }
    expect(reactionToNode(video, 'fresh', 0)[0].line).not.toEqual(reactionToNode(picture, 'fresh', 0)[0].line)
    expect(reactionToNode(video, 'drop', 1)[0].line?.[0]).toContain('4秒')
    expect(reactionToNode(picture, 'wander', 2)).not.toEqual(reactionToNode(picture, 'wander', 0))
  })

  it('reserves thumbs up for finished work and keeps reduced motion still', () => {
    const lines = reactionToNode(picture, 'fresh', 0)
    expect(visitBeats(lines, false).some(b => b.face === 'yes')).toBe(true)
    expect(visitBeats(reactionToNode(picture, 'error', 0), false, false).some(b => b.face === 'yes')).toBe(false)
    expect(visitBeats(lines, true)).toHaveLength(1)
    expect(spottedBeats(true).map(b => b.face)).toEqual(['caught', 'blink', 'puff', 'wink'])
    expect(spottedBeats(false)[1].duck).toBe(true)
  })
})
