import { describe, it, expect } from 'vitest'
import { createVisibleCanvasNodesSelector, getVisibleCanvasNodesForRender } from './useCanvasViewport'
import { createGenerationNode } from '../model/graphOps'
import { CanvasSpatialIndex } from './canvasSpatialIndex'

describe('indexed canvas visibility', () => {
  it('falls back safely for extreme imported coordinates', () => {
    const index = new CanvasSpatialIndex()
    const node = createGenerationNode({ id: 'extreme', kind: 'asset', x: 1e20, y: -1e20 })
    index.update([node])
    expect(index.query({ left: 1e20, right: 1e20, top: -1e20, bottom: -1e20 })).toEqual([node])
    expect(index.query({ left: -100, right: 100, top: -100, bottom: 100 })).toEqual([])
  })
  it('matches the scan across negative coordinates, zoom, movement, resize, deletion and project changes', () => {
    const select = createVisibleCanvasNodesSelector()
    let nodes = Array.from({ length: 3000 }, (_, index) => ({
      ...createGenerationNode({ id: `${index}`, kind: index % 3 === 0 ? 'audio' : 'asset',
        x: ((index * 371) % 20000) - 10000, y: ((index * 113) % 10000) - 5000 }),
    }))
    nodes[1] = { ...nodes[1], size: { width: 100000, height: 100000 } }
    const check = () => {
      for (const zoom of [0.01, 0.2, 0.55, 1, 2]) for (const x of [-5000, 0, 12000]) {
        const params = { nodes, zoom, offset: { x, y: -800 }, stageSize: { width: 1200, height: 800 } }
        expect(select(params)).toEqual(getVisibleCanvasNodesForRender(params))
      }
    }
    check()
    nodes = nodes.slice(7).reverse().map((node, index) => index % 9 ? node : {
      ...node, position: { x: index * 7, y: -index * 5 }, size: { width: 500, height: 100 }, title: 'changed',
    })
    check()
    nodes = []
    check()
    nodes = Array.from({ length: 1000 }, (_, index) => createGenerationNode({ id: `${index}`, kind: 'asset', x: index * 400, y: 0 }))
    check()
  })
})
