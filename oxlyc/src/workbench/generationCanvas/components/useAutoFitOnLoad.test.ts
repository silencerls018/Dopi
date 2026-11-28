import { describe, expect, it } from 'vitest'
import { createGenerationNode } from '../model/graphOps'
import { anyNodeVisibleInViewport, isInteractiveFirstNodeInsertion } from './useAutoFitOnLoad'

const node = createGenerationNode({ id: 'node-1', kind: 'text', x: 0, y: 0 })

describe('anyNodeVisibleInViewport', () => {
  const nodes = [{ ...node, position: { x: 40, y: 40 } }]

  it('does not treat a collapsed or invalid zoom as a visible saved viewport', () => {
    for (const zoom of [0, -1, Number.NaN, Infinity]) {
      expect(anyNodeVisibleInViewport(nodes, zoom, { x: 0, y: 0 }, 1200, 800)).toBe(false)
    }
    expect(anyNodeVisibleInViewport(nodes, 1, { x: 0, y: 0 }, 1200, 800)).toBe(true)
  })

  it('does not report visible nodes while the workspace has no layout', () => {
    expect(anyNodeVisibleInViewport(nodes, 1, { x: 0, y: 0 }, 0, 800)).toBe(false)
    expect(anyNodeVisibleInViewport(nodes, 1, { x: 0, y: 0 }, 1200, 0)).toBe(false)
  })
})

describe('isInteractiveFirstNodeInsertion', () => {
  it('recognizes the selected first node as an interactive insertion', () => {
    expect(
      isInteractiveFirstNodeInsertion(
        [{ ...node, position: { x: 240, y: 240 } }],
        ['node-1'],
        1,
        { x: 0, y: 0 },
        1200,
        800,
      ),
    ).toBe(true)
  })

  it('does not suppress auto-fit for loaded or multi-node canvases', () => {
    expect(isInteractiveFirstNodeInsertion([node], [], 1, { x: 0, y: 0 }, 1200, 800)).toBe(false)
    expect(
      isInteractiveFirstNodeInsertion([node, { ...node, id: 'node-2' }], ['node-1'], 1, { x: 0, y: 0 }, 1200, 800),
    ).toBe(false)
  })

  it('does not suppress auto-fit when the selected first node is off-screen', () => {
    expect(
      isInteractiveFirstNodeInsertion(
        [{ ...node, position: { x: 240, y: 240 } }],
        ['node-1'],
        1,
        { x: -2000, y: -2000 },
        1200,
        800,
      ),
    ).toBe(false)
  })
})
