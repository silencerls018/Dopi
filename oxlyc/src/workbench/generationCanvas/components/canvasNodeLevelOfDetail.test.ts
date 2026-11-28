import { describe, expect, it } from 'vitest'
import {
  LIGHTWEIGHT_NODE_RENDER_THRESHOLD,
  shouldRenderFullNodeContent,
  shouldUseLightweightNodeRendering,
} from './canvasNodeLevelOfDetail'

describe('canvas node level of detail', () => {
  it('uses lightweight rendering only for large zoomed-out canvases', () => {
    expect(shouldUseLightweightNodeRendering(LIGHTWEIGHT_NODE_RENDER_THRESHOLD, 0.3)).toBe(false)
    expect(shouldUseLightweightNodeRendering(LIGHTWEIGHT_NODE_RENDER_THRESHOLD + 1, 0.3)).toBe(true)
    expect(shouldUseLightweightNodeRendering(LIGHTWEIGHT_NODE_RENDER_THRESHOLD + 1, 1)).toBe(false)
  })

  it('keeps selected and focused nodes fully interactive in lightweight mode', () => {
    expect(shouldRenderFullNodeContent({ lightweightMode: true, selected: false, focusFlash: false })).toBe(false)
    expect(shouldRenderFullNodeContent({ lightweightMode: true, selected: true, focusFlash: false })).toBe(true)
    expect(shouldRenderFullNodeContent({ lightweightMode: true, selected: false, focusFlash: true })).toBe(true)
    expect(shouldRenderFullNodeContent({ lightweightMode: false, selected: false, focusFlash: false })).toBe(true)
  })

  it.each(['image', 'video'] as const)('uses a cached static %s preview instead of the full editor in overview', (type) => {
    const node = { kind: type, result: { id: 'result', type, url: 'oxlyc-local://asset/project/media', createdAt: 1 } }
    expect(shouldRenderFullNodeContent({ lightweightMode: true, selected: false, focusFlash: false, node })).toBe(false)
    expect(shouldRenderFullNodeContent({ lightweightMode: false, selected: false, focusFlash: false, node })).toBe(true)
    expect(shouldRenderFullNodeContent({ lightweightMode: true, selected: true, focusFlash: false, node })).toBe(true)
  })

  it.each(['comfyui', 'cthink', 'whiteboard', 'panorama', 'scene3d', 'model3d'] as const)('does not unmount a %s editor session on zoom out', (kind) => {
    expect(shouldRenderFullNodeContent({ lightweightMode: true, selected: false, focusFlash: false, node: { kind } })).toBe(true)
  })

  it('keeps an imported model viewer mounted too', () => {
    expect(shouldRenderFullNodeContent({ lightweightMode: true, selected: false, focusFlash: false,
      node: { kind: 'asset', result: { id: 'model', type: 'model3d', url: 'model.glb', createdAt: 1 } } })).toBe(true)
  })

  it('keeps the overview pointer owner until release, then restores the selected editor', () => {
    const input = { lightweightMode: true, selected: true, focusFlash: false }
    expect(shouldRenderFullNodeContent({ ...input, interactionActive: true })).toBe(false)
    expect(shouldRenderFullNodeContent({ ...input, interactionActive: false })).toBe(true)
  })
})
