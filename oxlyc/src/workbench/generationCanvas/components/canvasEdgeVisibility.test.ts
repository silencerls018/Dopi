import { describe, expect, it } from 'vitest'
import {
  nextCanvasEdgeVisibilityPreference,
  resolveCanvasEdgeDisplayMode,
} from './canvasEdgeVisibility'

describe('canvas edge visibility', () => {
  it('shows every edge at normal zoom and automatically hides them when zoomed far out', () => {
    expect(resolveCanvasEdgeDisplayMode({ preference: 'auto', zoom: 1, selectedNodeCount: 0 })).toBe('all')
    expect(resolveCanvasEdgeDisplayMode({ preference: 'auto', zoom: 0.45, selectedNodeCount: 0 })).toBe('hidden')
  })

  it('shows only incident edges for a selection while automatically zoom-hidden', () => {
    expect(resolveCanvasEdgeDisplayMode({ preference: 'auto', zoom: 0.3, selectedNodeCount: 1 })).toBe('incident')
  })

  it('lets the manual preference override automatic behavior', () => {
    expect(resolveCanvasEdgeDisplayMode({ preference: 'shown', zoom: 0.2, selectedNodeCount: 0 })).toBe('all')
    expect(resolveCanvasEdgeDisplayMode({ preference: 'hidden', zoom: 1, selectedNodeCount: 1 })).toBe('hidden')
    expect(nextCanvasEdgeVisibilityPreference('all')).toBe('hidden')
    expect(nextCanvasEdgeVisibilityPreference('hidden')).toBe('shown')
    expect(nextCanvasEdgeVisibilityPreference('incident')).toBe('shown')
  })
})
