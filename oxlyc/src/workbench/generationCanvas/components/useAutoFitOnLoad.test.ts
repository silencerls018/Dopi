import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createGenerationNode } from '../model/graphOps'
import { anyNodeVisibleInViewport, isInteractiveFirstNodeInsertion, useAutoFitOnLoad } from './useAutoFitOnLoad'

const node = createGenerationNode({ id: 'node-1', kind: 'text', x: 0, y: 0 })

describe('useAutoFitOnLoad', () => {
  afterEach(() => { vi.restoreAllMocks() })

  function ViewportProbe(overrides: Partial<Parameters<typeof useAutoFitOnLoad>[0]> = {}) {
    const settle = vi.fn()
    const fitView = vi.fn()
    const stageSize = { width: 1200, height: 800 }
    vi.spyOn(React, 'useState').mockReturnValue([null, settle])
    vi.spyOn(React, 'useLayoutEffect').mockImplementation(effect => { effect() })
    useAutoFitOnLoad({
      nodes: [node], selectedNodeIds: [], activeCategoryId: 'shots', categoryViewports: {},
      stageRef: { current: { getBoundingClientRect: () => stageSize } as HTMLDivElement },
      stageSize, fitView, zoomRef: { current: 1 }, offsetRef: { current: { x: 0, y: 0 } },
      ...overrides,
    })
    return { settle, fitView }
  }

  it('fits during layout as soon as the hidden stage has a measurable size', () => {
    const hidden = ViewportProbe({ stageSize: { width: 0, height: 0 } })
    expect(hidden.fitView).not.toHaveBeenCalled()
    expect(hidden.settle).not.toHaveBeenCalled()
    const visible = ViewportProbe()
    expect(visible.fitView).toHaveBeenCalledOnce()
    expect(visible.settle).toHaveBeenCalledWith('shots')
  })

  it('keeps a visible saved viewport and repairs an off-screen one on the same frame', () => {
    for (const x of [0, -2000]) {
      const offset = { x, y: 0 }
      const saved = ViewportProbe({ categoryViewports: { shots: { zoom: 1, offset } }, offsetRef: { current: offset } })
      expect(saved.fitView).toHaveBeenCalledTimes(x === 0 ? 0 : 1)
      expect(saved.settle).toHaveBeenCalledWith('shots')
    }
  })

  it('settles empty and newly edited canvases without moving the camera', () => {
    for (const state of [ViewportProbe({ nodes: [] }), ViewportProbe({ selectedNodeIds: [node.id] })]) {
      expect(state.fitView).not.toHaveBeenCalled()
      expect(state.settle).toHaveBeenCalledWith('shots')
    }
  })
})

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
