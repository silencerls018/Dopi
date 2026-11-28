import { beforeEach, describe, expect, it } from 'vitest'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { createDepthVideoNode, DEPTH_VIDEO_DEFAULTS, isDepthVideoNode, readDepthVideoSettings } from './depthVideoNode'

describe('depthVideoNode', () => {
  beforeEach(() => useGenerationCanvasStore.setState({ nodes: [], edges: [], groups: [], selectedNodeIds: [] }))

  it('derives a connected local depth-video node without mutating the source', () => {
    const store = useGenerationCanvasStore.getState()
    const source = store.addNode({ kind: 'video', title: 'source' })
    store.updateNode(source.id, { result: { id: 'result', type: 'video', url: 'file:///clip.mp4', createdAt: 1 } })
    const derived = createDepthVideoNode(source.id, { x: 600, y: 200 })
    expect(derived && isDepthVideoNode(derived)).toBe(true)
    expect(readDepthVideoSettings(derived!)).toEqual(DEPTH_VIDEO_DEFAULTS)
    expect(useGenerationCanvasStore.getState().edges).toEqual(expect.arrayContaining([
      expect.objectContaining({ source: source.id, target: derived!.id }),
    ]))
    expect(useGenerationCanvasStore.getState().nodes.find((node) => node.id === source.id)?.result?.url).toBe('file:///clip.mp4')
  })

  it('refuses a node without an actual video result', () => {
    const source = useGenerationCanvasStore.getState().addNode({ kind: 'video' })
    expect(createDepthVideoNode(source.id)).toBeNull()
  })
})
