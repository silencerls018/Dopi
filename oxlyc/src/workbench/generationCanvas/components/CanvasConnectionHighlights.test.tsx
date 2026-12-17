import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, it, vi } from 'vitest'
import { CanvasConnectionHighlights } from './CanvasConnectionHighlights'
import * as preferences from './connectionHighlightPreference'

vi.mock('./useFlowPaused', () => ({ useFlowPaused: () => false }))
afterEach(() => { vi.restoreAllMocks() })

const nodes = ['a', 'b', 'c', 'd'].map((id, i) => ({
  id, title: id, kind: 'image' as const, position: { x: i * 400, y: 100 },
}))
const edges = [{ id: 'a-b', source: 'a', target: 'b' }, { id: 'b-c', source: 'b', target: 'c' }]
const render = (selected: string[], wireNodeId?: string, zoom = 1) => renderToStaticMarkup(
  <CanvasConnectionHighlights nodes={nodes} edges={edges} selectedNodeIds={new Set(selected)}
    highlightedNodeIds={new Set(selected)} zoom={zoom} wireNodeId={wireNodeId} />,
)

it('limits themed frames to selected connections and the explicit assistant source', () => {
  vi.spyOn(preferences, 'useConnectionStyle').mockReturnValue('rose')
  expect(render(['d'])).toBe('')
  const view = render(['a', 'd'])
  expect(view.match(/data-theme-frame="rose"/g)).toHaveLength(2)
  expect(view).toContain('translate(-4.5px, 95.5px)')
  expect(view).toContain('translate(395.5px, 95.5px)')
  expect(render([], 'c').match(/data-theme-frame/g)).toHaveLength(1)
  expect(render(['b'], 'b').match(/data-theme-frame/g)).toHaveLength(3)
})

it('keeps a still outline when flow is off and omits tiny stamps at overview zoom', () => {
  vi.spyOn(preferences, 'useConnectionStyle').mockReturnValue('circuit')
  vi.spyOn(preferences, 'useFlowStyle').mockReturnValue('off')
  expect(render([], 'c')).toContain('data-still="true"')
  expect(render([], 'c')).toContain('<canvas')
  expect(render([], 'c', .3)).not.toContain('<canvas')
})

it('preserves the original optional outline on a classic style', () => {
  expect(render(['d'], 'b')).toBe('')
  vi.spyOn(preferences, 'useConnectionHighlightColor').mockReturnValue('moonstone')
  expect(render(['d'], 'b').match(/class="generation-canvas-v2__connection-highlight"/g)).toHaveLength(1)
})
