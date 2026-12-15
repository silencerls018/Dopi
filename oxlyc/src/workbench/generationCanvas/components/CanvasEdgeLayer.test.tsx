import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import type { GenerationCanvasEdge, GenerationCanvasNode } from '../model/generationCanvasTypes'
import CanvasEdgeLayer from './CanvasEdgeLayer'

vi.mock('./CanvasEdgeRaster', () => ({ CanvasEdgeRaster: () => null }))

it('renders only the supplied material edges for a shot, including one ordinary control for a shared start/end drawing', () => {
  const video: GenerationCanvasNode = {
    id:'video', kind:'video', title:'N13', position:{x:510,y:40},
    meta:{shotBlockingReferenceMentions:true, shotBlockingEndpoints:{startVideoId:'video',endVideoId:'video'}},
  }
  const image: GenerationCanvasNode = {
    id:'image', kind:'image', title:'站位', position:{x:15,y:70},
    meta:{sceneDraftKey:'shot-blocking:video',blockingForVideoNodeId:'video'},
  }
  const edge: GenerationCanvasEdge = {id:'edge',source:image.id,target:video.id,mode:'character_ref',order:0}
  const noop = () => {}
  const render = (edges:GenerationCanvasEdge[]) => renderToStaticMarkup(<CanvasEdgeLayer
    edges={edges} nodeById={new Map([[image.id,image],[video.id,video]])} zoom={1} visibleNodeIds={null}
    selectedNodeIds={new Set([video.id])} activeEdge={null} readOnly={false} pendingConnectionSourceId=""
    pendingConnectionSourceSide="right" pendingCursorPos={null} onSetActiveEdge={noop} onDisconnectEdge={noop}
    getCanvasPointFromClientPoint={()=>null} />)
  const visible = render([edge])
  expect(visible).toContain('data-mode="character_ref" data-edge-id="edge" data-source-id="image" data-target-id="video"')
  expect(visible.match(/class="generation-canvas-v2__edge-hit"/g)).toHaveLength(1)
  expect(visible).not.toMatch(/data-blocking-link|data-blocking-curve/)
  expect(render([])).not.toMatch(/data-edge-id|data-blocking-link|data-blocking-curve/)
})
