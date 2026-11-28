import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { useWorkbenchStore } from '../workbenchStore'
import { addAssetToCurrentCanvas, resolveAssetCanvasCenterPosition } from './addAssetToCurrentCanvas'
import type { AssetRef } from './assetTypes'

function asset(kind: AssetRef['kind']): AssetRef {
  return {
    id: `${kind}-1`,
    kind,
    name: `${kind}-sample.${kind === 'image' ? 'png' : kind === 'video' ? 'mp4' : 'wav'}`,
    renderUrl: `oxlyc-local://asset/project-1/${kind}-sample`,
    source: 'project',
    origin: { source: 'project', projectId: 'project-1', relativePath: `assets/${kind}-sample` },
  }
}

describe('add asset to current canvas', () => {
  afterEach(() => vi.unstubAllGlobals())

  beforeEach(() => {
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], selectedNodeIds: [], groups: [] })
    useGenerationCanvasStore.getState().setCanvasTransform(2, { x: 100, y: 60 })
    useWorkbenchStore.setState({ activeCategoryId: 'shots' })
  })

  it('centers the new node in canvas coordinates at the current zoom and offset', () => {
    expect(resolveAssetCanvasCenterPosition('asset', {
      width: 1000,
      height: 700,
      zoom: 2,
      offset: { x: 100, y: 60 },
    })).toEqual({ x: 30, y: 5 })
  })

  it.each(['image', 'video', 'audio'] as const)('adds %s to the active canvas', (kind) => {
    const nodeId = addAssetToCurrentCanvas(asset(kind))
    const state = useGenerationCanvasStore.getState()
    const node = state.nodes.find((candidate) => candidate.id === nodeId)

    expect(node).toMatchObject({
      kind: kind === 'audio' ? 'audio' : 'asset',
      categoryId: 'shots',
      result: { type: kind, url: asset(kind).renderUrl },
      status: 'success',
    })
    expect(state.selectedNodeIds).toEqual([nodeId])
  })

  it.each(['image', 'video', 'audio'] as const)('reveals the final %s node after avoiding occupied space', (kind) => {
    const events = new EventTarget()
    vi.stubGlobal('window', Object.assign(events, { innerWidth: 1200, innerHeight: 800 }))
    const nodeKind = kind === 'audio' ? 'audio' : 'asset'
    const center = resolveAssetCanvasCenterPosition(nodeKind, {
      width: 1200, height: 800, zoom: 2, offset: { x: 100, y: 60 },
    })
    const blocker = useGenerationCanvasStore.getState().addNode({
      kind: nodeKind, position: center, categoryId: 'shots',
    })
    const focusedNodes: unknown[] = []
    events.addEventListener('oxlyc-focus-generation-node', (event) => {
      const { nodeId } = (event as CustomEvent<{ nodeId: string }>).detail
      focusedNodes.push(useGenerationCanvasStore.getState().nodes.find((node) => node.id === nodeId))
    })

    const nodeId = addAssetToCurrentCanvas(asset(kind))
    const state = useGenerationCanvasStore.getState()
    const node = state.nodes.find((candidate) => candidate.id === nodeId)!

    expect(node.position).not.toEqual(center)
    expect(state.nodes.find((candidate) => candidate.id === blocker.id)?.position).toEqual(center)
    expect(focusedNodes).toEqual([node])
    expect(focusedNodes[0]).toMatchObject({
      id: nodeId, status: 'success', result: { type: kind, url: asset(kind).renderUrl },
    })
    expect(state.selectedNodeIds).toEqual([nodeId])
  })
})
