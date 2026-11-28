import { describe, expect, it } from 'vitest'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { createVisibleCanvasNodesSelector, getVisibleCanvasNodesForRender } from './useCanvasViewport'

function node(id: string, x: number, y: number): GenerationCanvasNode {
  return {
    id,
    kind: 'image',
    title: id,
    prompt: '',
    position: { x, y },
  } as GenerationCanvasNode
}

describe('getVisibleCanvasNodesForRender', () => {
  it('preloads one screen on each side with equivalent indexed and linear bounds at different zooms', () => {
    for (const zoom of [0.5, 1, 2]) {
      const make = (id: string, x: number, y: number) => ({ ...node(id, x / zoom, y / zoom), size: { width: 10 / zoom, height: 10 / zoom } })
      const targets = [make('left', -999, 0), make('right', 1999, 0), make('top', 0, -799), make('bottom', 0, 1599), make('outside', 2101, 0)]
      const params = { nodes: targets, zoom, offset: { x: 0, y: 0 }, stageSize: { width: 1000, height: 800 }, overscanScreens: 1 }
      expect(getVisibleCanvasNodesForRender(params).map(n => n.id)).toEqual(['left', 'right', 'top', 'bottom'])
      const filler = Array.from({ length: 130 }, (_, i) => make(`far${i}`, 10000 + i * 100, 10000))
      expect(createVisibleCanvasNodesSelector()({ ...params, nodes: [...targets, ...filler] }).map(n => n.id)).toEqual(['left', 'right', 'top', 'bottom'])
    }
  })
  it('reuses the visible list during pan without hiding media updates, deletion or project changes', () => {
    const select = createVisibleCanvasNodesSelector()
    const firstNode = node('same-id', 40, 40)
    const params = { nodes: [firstNode], zoom: 1, offset: { x: 0, y: 0 }, stageSize: { width: 1200, height: 800 } }
    const first = select(params)
    expect(select({ ...params, offset: { x: -1, y: 0 } })).toBe(first)
    const updated = { ...firstNode, title: 'Updated media', result: { id: 'new', type: 'image' as const, url: 'asset://new.png' } }
    expect(select({ ...params, nodes: [updated] })[0]).toBe(updated)
    expect(select({ ...params, offset: { x: -5000, y: 0 } })).toEqual([])
    expect(select({ ...params, nodes: [] })).toEqual([])
    const otherProject = { ...firstNode, title: 'Other project' }
    expect(select({ ...params, nodes: [otherProject] })[0]).toBe(otherProject)
    expect(select(params)[0]).toBe(firstNode)
  })

  it('does not mount every node in a large canvas before the stage is measured', () => {
    const nodes = Array.from({ length: 80 }, (_, index) => node(`n${index}`, index * 360, 0))

    expect(
      getVisibleCanvasNodesForRender({
        nodes,
        zoom: 1,
        offset: { x: 0, y: 0 },
        stageSize: { width: 0, height: 0 },
      }),
    ).toEqual([])
  })

  it('does not mount a small canvas before the stage is measured', () => {
    const nodes = Array.from({ length: 10 }, (_, index) => node(`n${index}`, index * 360, 0))

    expect(
      getVisibleCanvasNodesForRender({
        nodes,
        zoom: 1,
        offset: { x: 0, y: 0 },
        stageSize: { width: 0, height: 0 },
      }),
    ).toEqual([])
  })

  it('culls far-away media even when the canvas has fewer than fifty nodes', () => {
    const nodes = [node('visible', 40, 40), node('far-away', 50_000, 50_000)]

    expect(
      getVisibleCanvasNodesForRender({
        nodes,
        zoom: 1,
        offset: { x: 0, y: 0 },
        stageSize: { width: 1200, height: 800 },
      }).map((item) => item.id),
    ).toEqual(['visible'])
  })

  it('keeps overscan stable in screen pixels across zoom levels', () => {
    const justInsideScreenOverscan = node('inside', 2_500, 0)
    const outsideScreenOverscan = node('outside', 3_100, 0)

    expect(
      getVisibleCanvasNodesForRender({
        nodes: [justInsideScreenOverscan, outsideScreenOverscan],
        zoom: 0.5,
        offset: { x: 0, y: 0 },
        stageSize: { width: 1000, height: 700 },
      }).map((item) => item.id),
    ).toEqual(['inside'])
  })
})
