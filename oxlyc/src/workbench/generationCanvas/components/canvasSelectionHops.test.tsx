import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { canvasSelectionHops } from './canvasSelectionHops'
import { useCanvasEdgeVisibility } from './useCanvasEdgeVisibility'

const edges = (...pairs: string[]) => pairs.map(([source, target], i) => ({ id: String(i), source, target }))

describe('canvas selection focus', () => {
  it('stops at two undirected hops, regardless of edge order, loops and duplicate paths', () => {
    const graph = edges('ab', 'bc', 'cd', 'ea', 'ce', 'bc', 'aa', 'ef', 'fg', 'xy')
    for (const order of [graph, [...graph].reverse()]) {
      const result = canvasSelectionHops(order, new Set(['a']), true)
      expect(result.highlightedNodeIds).toEqual(new Set(['a', 'b', 'e']))
      expect(result.secondHopNodeIds).toEqual(new Set(['c', 'f']))
    }
  })

  it('keeps every selection and direct neighbor out of the second tier in a multi-selection', () => {
    const result = canvasSelectionHops(edges('ab', 'bc', 'cd', 'de', 'ef', 'fg'), new Set(['a', 'c', 'g']), true)
    expect(result.highlightedNodeIds).toEqual(new Set(['a', 'b', 'c', 'd', 'f', 'g']))
    expect(result.secondHopNodeIds).toEqual(new Set(['e']))
  })

  it('handles empty selections and isolated nodes', () => {
    expect(canvasSelectionHops(edges('ab'), new Set(), true)).toEqual({
      highlightedNodeIds: new Set(), secondHopNodeIds: new Set(),
    })
    expect(canvasSelectionHops([], new Set(['a']), true)).toEqual({
      highlightedNodeIds: new Set(['a']), secondHopNodeIds: new Set(),
    })
  })

  it('shows all in-view edges by default at every zoom and uses the full graph for focus', () => {
    const graph = edges('ab', 'bc', 'cd')
    const edgesForRender = [graph[0], graph[2]]
    function read(zoom: number, selectedNodeIds: string[], showFocusDepth?: boolean) {
      let result!: ReturnType<typeof useCanvasEdgeVisibility>
      function Probe() {
        result = useCanvasEdgeVisibility({
          zoom, edges: graph, edgesForRender, selectedNodeIds, showFocusDepth,
        })
        return null
      }
      renderToStaticMarkup(<Probe />)
      return result
    }
    const standard = read(1, ['a'])
    expect(standard.highlightedNodeIds).toEqual(new Set(['a', 'b']))
    expect(standard.secondHopNodeIds.size).toBe(0)
    for (const zoom of [1, 0.45, 0.3]) {
      const initial = read(zoom, [])
      expect(initial.allEdgesVisible).toBe(true)
      expect(initial.displayedEdges).toEqual(edgesForRender)
      const focused = read(zoom, ['a'], true)
      expect(focused.displayedEdges).toEqual(edgesForRender)
      expect(focused.highlightedNodeIds).toEqual(standard.highlightedNodeIds)
      expect(focused.secondHopNodeIds).toEqual(new Set(['c']))
    }
  })
})
