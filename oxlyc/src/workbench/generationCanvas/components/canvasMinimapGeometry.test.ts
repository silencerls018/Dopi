import { describe, expect, it } from 'vitest'
import { createMinimapGeometrySelector } from './canvasMinimapGeometry'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'

describe('minimap geometry cache', () => {
  it('reuses pixels on content edits but invalidates movement, size and identity', () => {
    const node = { id: 'one', kind: 'image', position: { x: 10, y: 20 }, size: { width: 320, height: 200 }, title: 'original' } as GenerationCanvasNode
    const select = createMinimapGeometrySelector()
    const first = select([node])
    expect(select([{ ...node, title: 'renamed', prompt: 'updated' }])).toBe(first)
    const moved = select([{ ...node, position: { x: 11, y: 20 } }])
    expect(moved).not.toBe(first)
    expect(select([{ ...node, id: 'other' }])).not.toBe(moved)
    expect(select([])).toEqual([])
  })
})
