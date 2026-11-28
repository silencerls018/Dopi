import { afterEach, expect, it } from 'vitest'
import { useGenerationCanvasStore as canvas } from '../store/generationCanvasStore'
import { applyCanvasEvent, type CanvasProjection } from './canvasEventReducer'
import { setCanvasEventSinkForTests, type CanvasShadowEvent } from './canvasEventEmitter'
import type { GenerationCanvasNode, NodeGroup } from '../model/generationCanvasTypes'

afterEach(() => setCanvasEventSinkForTests(null))
const projection = (): CanvasProjection => structuredClone({ nodes: canvas.getState().nodes, edges: canvas.getState().edges, groups: canvas.getState().groups })
function seed(grouped = false) {
  const nodes: GenerationCanvasNode[] = [
    { id: 'source', kind: 'asset', title: 'Source', prompt: '', categoryId: 'shots', position: { x: 0, y: 0 },
      result: { type: 'image', url: 'https://example.test/reference.png', createdAt: 1 }, ...(grouped ? { groupId: 'group' } : {}) },
    { id: 'target', kind: 'image', title: 'Target', prompt: '', categoryId: 'shots', position: { x: 400, y: 0 },
      meta: { archetype: { id: 'nano-banana', modeId: 't2i' } } },
  ]
  const groups: NodeGroup[] = grouped ? [{ id: 'group', name: 'Group', categoryId: 'shots', nodeIds: ['source'], createdAt: 1, updatedAt: 1 }] : []
  canvas.getState().restoreSnapshot({ nodes, edges: [], groups, selectedNodeIds: [] })
}
function capture(action: () => void) {
  const before = projection()
  const events: CanvasShadowEvent[] = []
  setCanvasEventSinkForTests(batch => events.push(...batch))
  action()
  const after = projection()
  const replayed = events.reduce(applyCanvasEvent, before)
  expect(replayed).toEqual(after)
  // Applying the same tail again must remain safe when the saved seq lags.
  expect(events.reduce(applyCanvasEvent, replayed)).toEqual(after)
  expect(new Set(events.map(event => event.txnId)).size).toBe(1)
  setCanvasEventSinkForTests(null)
}
const mode = () => (canvas.getState().nodes.find(node => node.id === 'target')!.meta!.archetype as { modeId: string }).modeId

it('logs automatic promotion and demotion with direct reference connections', () => {
  seed()
  capture(() => canvas.getState().connectNodes('source', 'target', 'reference'))
  expect(mode()).toBe('edit')
  capture(() => canvas.getState().disconnectEdge(canvas.getState().edges[0].id))
  expect(mode()).toBe('t2i')
})
it('logs automatic promotion from the manual connection entry', () => {
  seed()
  canvas.getState().startConnection('source')
  capture(() => canvas.getState().connectToNode('target'))
  expect(mode()).toBe('edit')
})
it.each(['single', 'selected'] as const)('logs mode demotion when the %s source is removed', kind => {
  seed()
  canvas.getState().connectNodes('source', 'target', 'reference')
  if (kind === 'selected') canvas.getState().selectNode('source')
  capture(() => kind === 'single' ? canvas.getState().deleteNode('source') : canvas.getState().deleteSelectedNodes())
  expect(mode()).toBe('t2i')
})
it('logs the committed mode when a requested edit mode is normalized back to text', () => {
  seed()
  capture(() => canvas.getState().updateNode('target', { meta: { archetype: { id: 'nano-banana', modeId: 'edit' } } }))
  expect(mode()).toBe('t2i')
})
it.each(['single', 'batch'] as const)('logs local-reference mode normalization for %s metadata updates', kind => {
  seed()
  const patch = { meta: { archetype: { id: 'nano-banana', modeId: 't2i' }, referenceImageUrls: ['https://example.test/local.png'] } }
  capture(() => kind === 'single' ? canvas.getState().updateNode('target', patch) : canvas.getState().updateNodes([{ nodeId: 'target', patch }]))
  expect(mode()).toBe('edit')
})
it('logs demotion when a reference group and its source nodes are deleted', () => {
  seed(true)
  canvas.getState().startConnection('target', 'left')
  canvas.getState().connectToGroup('group')
  expect(mode()).toBe('edit')
  capture(() => canvas.getState().deleteGroup('group', true))
  expect(mode()).toBe('t2i')
})
it('logs demotion when the last source leaves its reference group', () => {
  seed(true)
  canvas.getState().startConnection('target', 'left')
  canvas.getState().connectToGroup('group')
  capture(() => canvas.getState().removeNodeFromGroup('source'))
  expect(mode()).toBe('t2i')
})
