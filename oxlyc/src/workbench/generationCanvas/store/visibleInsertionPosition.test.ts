import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { visibleInsertionPosition } from './visibleInsertionPosition'
import { registerInsertionViewport } from './insertionViewport'
import { useGenerationCanvasStore } from './generationCanvasStore'
import { getGenerationNodeFootprintSize } from '../model/generationNodeKinds'
import { resolveNodeFootprintSize } from '../nodes/nodeSizing'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import type { DragEvent } from 'react'
import { handleCanvasStageDrop } from '../components/canvasStageDrop'
import { ASSET_LIBRARY_DRAG_MIME, serializeAssetLibraryDrag } from '../../assets/assetLibraryDrag'
import { importLocalMediaFilesToGenerationCanvas } from '../adapters/assetImportAdapter'
import { deliverProductionDesignToCanvas, type ProductionDesignCanvasPayload } from '../../creation/productionDesignCanvasDelivery'

const view = { x: -2400, y: -1600, width: 1600, height: 1200 }
function expectVisible(node: GenerationCanvasNode) {
  expectBoundsVisible(node, view, getGenerationNodeFootprintSize(node.kind, node.size, node))
}

function expectBoundsVisible(node: GenerationCanvasNode, bounds: typeof view, size: { width: number; height: number }) {
  expect(node.position.x).toBeGreaterThanOrEqual(bounds.x)
  expect(node.position.y).toBeGreaterThanOrEqual(bounds.y)
  expect(node.position.x + size.width).toBeLessThanOrEqual(bounds.x + bounds.width)
  expect(node.position.y + size.height).toBeLessThanOrEqual(bounds.y + bounds.height)
}

describe('visible insertion geometry', () => {
  it('uses nearby free space inside the viewport', () => {
    const result = visibleInsertionPosition({ x: -2200, y: -1400 }, { width: 400, height: 300 },
      [{ x: -2200, y: -1400, width: 400, height: 300 }], view)
    expect(result).toEqual({ x: -2200, y: -1100 })
  })

  it('keeps content visible even when the viewport is completely occupied', () => {
    const size = { width: 600, height: 500 }
    const result = visibleInsertionPosition({ x: 10000, y: 10000 }, size, [view], view)
    expect(result.x).toBeGreaterThanOrEqual(view.x)
    expect(result.y).toBeGreaterThanOrEqual(view.y)
    expect(result.x + size.width).toBeLessThanOrEqual(view.x + view.width)
    expect(result.y + size.height).toBeLessThanOrEqual(view.y + view.height)
  })

  it('anchors oversized groups at the visible top left instead of shifting their controls offscreen', () => {
    expect(visibleInsertionPosition({ x: 9000, y: 9000 }, { width: 3000, height: 2000 }, [], view))
      .toEqual({ x: view.x, y: view.y })
  })
})

describe('canvas insertion paths in a panned viewport', () => {
  let unregister: () => void
  beforeEach(() => {
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [], selectedNodeIds: [] })
    unregister = registerInsertionViewport(category => category === 'shots' ? view : undefined)
  })
  afterEach(() => unregister())

  it('places a new node using its custom dimensions and the current viewport', () => {
    const node = useGenerationCanvasStore.getState().addNode({ kind: 'image', categoryId: 'shots', size: { width: 700, height: 450 } })
    expectVisible(node)
  })

  it('keeps right-click copies visible while preserving their results and connections', () => {
    const store = useGenerationCanvasStore.getState()
    const source = store.addNode({ kind: 'image', categoryId: 'shots', position: { x: 8000, y: 8000 }, exactPosition: true })
    const target = store.addNode({ kind: 'image', categoryId: 'shots' })
    store.updateNode(source.id, { result: { id: 'image-result', type: 'image', url: 'asset://image', createdAt: 1 } })
    store.connectNodes(source.id, target.id)
    const copy = store.duplicateNodeWithConnections(source.id)!
    expectVisible(copy)
    expect(copy.result?.id).toBe('image-result')
    expect(useGenerationCanvasStore.getState().edges.some(edge => edge.source === copy.id && edge.target === target.id)).toBe(true)
    expect(useGenerationCanvasStore.getState().nodes.find(node => node.id === source.id)?.position).toEqual({ x: 8000, y: 8000 })
  })

  it('pastes and duplicates a cluster without clamping negative positions or distorting relative spacing', () => {
    const store = useGenerationCanvasStore.getState()
    const a = store.addNode({ kind: 'asset', categoryId: 'shots', position: { x: 9000, y: 9000 }, exactPosition: true })
    const b = store.addNode({ kind: 'asset', categoryId: 'shots', position: { x: 9500, y: 9100 }, exactPosition: true })
    const copies = store.duplicateNodesWithConnections([a.id, b.id])
    copies.forEach(expectVisible)
    expect(copies[1].position.x - copies[0].position.x).toBe(500)
    expect(copies[1].position.y - copies[0].position.y).toBe(100)
    store.selectNodes([a.id, b.id])
    store.copySelectedNodes()
    store.pasteNodes({ x: -2200, y: -1400 })
    const state = useGenerationCanvasStore.getState()
    const pasted = state.nodes.filter(node => state.selectedNodeIds.includes(node.id))
    pasted.forEach(expectVisible)
    expect(pasted[1].position.x - pasted[0].position.x).toBe(500)
    expect(pasted[1].position.y - pasted[0].position.y).toBe(100)
  })

  it('imports media as one compact batch in negative canvas coordinates', () => {
    const raw = serializeAssetLibraryDrag([0, 1, 2].map(index => ({
      kind: 'image', name: `image-${index}`, renderUrl: `asset://${index}`, origin: { source: 'canvas', nodeId: String(index) },
    })))
    handleCanvasStageDrop({
      clientX: 200, clientY: 200,
      currentTarget: { getBoundingClientRect: () => ({ left: 0, top: 0 }) },
      dataTransfer: { getData: (type: string) => type === ASSET_LIBRARY_DRAG_MIME ? raw : '', files: [] },
      preventDefault: () => undefined, stopPropagation: () => undefined,
    } as unknown as DragEvent<HTMLDivElement>, {
      readOnly: false, offset: { x: 2400, y: 1600 }, zoom: 1, activeCategoryId: 'shots',
    })
    const nodes = useGenerationCanvasStore.getState().nodes
    nodes.forEach(expectVisible)
    expect(nodes[0].position.y).toBe(nodes[1].position.y)
    expect(nodes[0].position.x).toBe(nodes[2].position.x)
    expect(nodes[1].position.x - nodes[0].position.x).toBe(getGenerationNodeFootprintSize('asset').width + 36)
  })

  it('keeps an actual member of an oversized sparse duplicate visible', () => {
    const store = useGenerationCanvasStore.getState()
    const a = store.addNode({ kind: 'asset', categoryId: 'shots', position: { x: 10000, y: 0 }, exactPosition: true })
    const b = store.addNode({ kind: 'asset', categoryId: 'shots', position: { x: 0, y: 10000 }, exactPosition: true })
    const copies = store.duplicateNodesWithConnections([a.id, b.id])
    expectVisible(copies[0])
    expect(copies[1].position.x - copies[0].position.x).toBe(-10000)
    expect(copies[1].position.y - copies[0].position.y).toBe(10000)
  })

  it('positions clipboard file imports as a batch after image dimensions are known', async () => {
    const files = [0, 1, 2].map(index => new File(['image'], `image-${index}.png`, { type: 'image/png' }))
    await importLocalMediaFilesToGenerationCanvas(files, {
      basePosition: { x: 3000, y: 4000 }, categoryId: 'shots', exactPosition: true,
      createObjectUrl: () => 'blob:preview', revokeObjectUrl: () => {},
      readImageDimensions: async () => ({ width: 600, height: 400 }),
      uploadFile: async () => ({ id: 'asset', name: 'image', userId: 'local', createdAt: '', updatedAt: '', data: { url: 'asset://image' } }),
      recoverFile: async () => null,
    })
    const nodes = useGenerationCanvasStore.getState().nodes
    nodes.forEach(expectVisible)
    expect(nodes[1].position.y).toBe(nodes[0].position.y)
    expect(nodes[2].position.x).toBe(nodes[0].position.x)
    expect(nodes[2].position.y - nodes[0].position.y).toBe(getGenerationNodeFootprintSize('asset', nodes[0].size).height + 36)
  })

  it.each([1600, 1800])('fits a new asset group in %i px and preserves manually moved members on retry', width => {
    const bounds = { ...view, width }
    unregister()
    unregister = registerInsertionViewport(category => category === 'shots' ? bounds : undefined)
    const payload: ProductionDesignCanvasPayload = { schema: 'production-design-canvas/v1', asset_groups: [{
      name: '角色', groupKey: 'characters', assetType: 'character', parentGroup: { key: 'scene', name: '场次' },
      nodes: [0, 1, 2].map(index => ({ assetId: `a${index}`, referenceTag: `@角色${index}`, title: `角色${index}`, prompt: '角色三视图' })),
    }] }
    deliverProductionDesignToCanvas(payload, { reveal: false })
    const store = useGenerationCanvasStore.getState()
    const nodes = store.nodes
    // At 1600px the third landscape preview wraps. The outside safety margin
    // can extend offscreen, but all previews and pinned editors must fit.
    for (const node of nodes) {
      if (width === 1600) expectBoundsVisible(node, bounds, resolveNodeFootprintSize(node))
      else expectBoundsVisible(node, bounds, getGenerationNodeFootprintSize(node.kind, node.size, node))
    }
    expect(new Set(nodes.map(node => node.groupId)).size).toBe(1)
    expect(new Set(nodes.map(node => node.position.y)).size).toBe(width === 1600 ? 2 : 1)
    expect(nodes[1].position.x - nodes[0].position.x).toBe(getGenerationNodeFootprintSize(nodes[0].kind, nodes[0].size, nodes[0]).width)
    store.moveNode(nodes[0].id, { x: -7000, y: -7000 })
    deliverProductionDesignToCanvas(payload, { reveal: false })
    expect(useGenerationCanvasStore.getState().nodes).toHaveLength(3)
    expect(useGenerationCanvasStore.getState().nodes[0].position).toEqual({ x: -7000, y: -7000 })
  })
})
