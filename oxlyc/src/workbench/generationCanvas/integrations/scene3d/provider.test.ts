import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { applyCanvasToolCall } from '../../agent/applyCanvasToolCall'
import { normalizeStoreSnapshot } from '../../store/canvasSnapshotNormalizer'
import Scene3DNode from './Scene3DNode'
import { getScene3DProvider, registerScene3DProvider, requireScene3DProvider, subscribeScene3DProvider, type Scene3DProvider } from './provider'

function replacement(): Scene3DProvider {
  return {
    Editor: () => createElement('span', null, 'Replacement scene'),
    createStagingReference: vi.fn(async () => ({ stagingNodeId: 'staging', targetNodeId: null, message: 'ready' })),
    createCameraMove: vi.fn(async () => ({ cameraMoveNodeId: 'camera', targetNodeId: null, message: 'ready' })),
  }
}

describe('replaceable 3D scene integration', () => {
  it('keeps persisted scenes and their previous results readable without a renderer', () => {
    const meta = { scene3dState: { version: 1, objects: [{ id: 'legacy-object', custom: 42 }] }, stagingAutoCapture: { targetNodeId: 'old-target' } }
    const snapshot = normalizeStoreSnapshot({ nodes: [{ id: 'legacy', kind: 'scene3d', title: 'Legacy scene', position: { x: 0, y: 0 }, meta,
      result: { id: 'preview', type: 'image', url: 'https://example.test/preview.png', createdAt: 1 },
    }], edges: [], groups: [], selectedNodeIds: [] })
    const node = snapshot.nodes[0]
    const before = JSON.stringify(node)
    const html = renderToStaticMarkup(createElement(Scene3DNode, { node }))
    expect(html).toContain('data-scene3d-unavailable="true"')
    expect(html).toContain('https://example.test/preview.png')
    expect(node.meta).toMatchObject(meta)
    expect(JSON.stringify(node)).toBe(before)
    expect(() => requireScene3DProvider()).toThrow('scene3d_provider_unavailable')
  })

  it('forwards existing tool requests into a registered replacement and disposes safely', async () => {
    const notify = vi.fn()
    const unsubscribe = subscribeScene3DProvider(notify)
    const old = registerScene3DProvider(replacement())
    const next = replacement()
    const dispose = registerScene3DProvider(next)
    try {
      old()
      expect(getScene3DProvider()).toBe(next)
      await expect(applyCanvasToolCall('create_staging_reference', { characters: [{ name: 'A', pose: 'standing' }] })).resolves.toMatchObject({ stagingNodeId: 'staging' })
      expect(next.createStagingReference).toHaveBeenCalledWith(expect.objectContaining({ characters: [{ name: 'A', pose: 'standing', facing: undefined }] }), expect.objectContaining({ inContext: expect.any(Function) }))
      await expect(applyCanvasToolCall('create_camera_move', { move: 'orbit_left', speed: 'slow' })).resolves.toMatchObject({ cameraMoveNodeId: 'camera' })
      expect(next.createCameraMove).toHaveBeenCalledWith(expect.objectContaining({ move: 'orbit_left', speed: 'slow' }), expect.objectContaining({ inContext: expect.any(Function) }))
    } finally {
      dispose()
      unsubscribe()
    }
    expect(getScene3DProvider()).toBeNull()
    expect(notify).toHaveBeenCalledTimes(3)
  })
})
