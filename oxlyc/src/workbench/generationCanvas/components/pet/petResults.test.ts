import { describe, expect, it } from 'vitest'
import type { GenerationCanvasNode, GenerationNodeResult } from '../../model/generationCanvasTypes'
import { useGenerationCanvasStore as canvas } from '../../store/generationCanvasStore'
import { petResults, visiblePetResults } from './petResults'

const image = (id: string): GenerationNodeResult => ({ id, type: 'image', url: `/${id}.png`, createdAt: 1 })
const card = (id: string): GenerationCanvasNode => ({
  id, kind: 'image', title: id, categoryId: 'cast', position: { x: 0, y: 0 },
  result: image('old'), status: 'success',
})
const restore = (nodes: GenerationCanvasNode[]) => canvas.getState().restoreSnapshot({ nodes, edges: [], groups: [] })

function capture(run: () => void) {
  const hits: GenerationCanvasNode[] = []
  const unsubscribe = canvas.subscribe((state, previous) => hits.push(...petResults(state, previous)))
  try { run() } finally { unsubscribe() }
  return hits.map(node => [node.id, node.status, node.result?.id])
}

describe('pet reactions to generation results', () => {
  it('captures synchronous generation and announces only the primary of a split batch', () => {
    restore([card('a'), { ...card('b'), kind: 'video' }])
    const store = canvas.getState()
    expect(capture(() => {
      store.appendNodeRun('a', { status: 'queued' })
      store.appendNodeRun('b', { status: 'running' })
      store.setNodeProgress('a', { percent: 50, taskId: 'task-1' })
      store.addNodeResult('a', { ...image('first'), batchResults: [image('second')] })
      store.addNodeResult('b', { id: 'movie', type: 'video', url: '/movie.mp4', createdAt: 2 })
    })).toEqual([['a', 'success', 'first'], ['b', 'success', 'movie']])
    expect(canvas.getState().nodes).toHaveLength(3)
  })

  it('ignores restoration, status-only download retries, manual imports and history rollbacks', () => {
    const store = canvas.getState()
    expect(capture(() => {
      restore([{ ...card('a'), history: [image('prior')] }])
      store.setNodeStatus('a', 'running')
      store.updateNode('a', { status: 'success', result: image('old') })
      store.setNodeStatus('a', 'running')
      store.rollbackHistory('a', 'prior')
      store.setNodeStatus('a', 'running')
      restore([card('a')])
      const imported = store.addNode({ kind: 'asset' })
      store.updateNode(imported.id, { status: 'success', result: image('uploaded') })
    })).toEqual([])
  })

  it('distinguishes errors from cancellations, timeouts, and subsequent delivery', () => {
    restore([card('a')])
    const store = canvas.getState()
    expect(capture(() => {
      store.appendNodeRun('a', { status: 'queued' })
      store.setNodeStatus('a', 'idle')
      store.appendNodeRun('a', { status: 'running' })
      store.setNodeStatus('a', 'error', 'test error')
      store.appendNodeRun('a', { status: 'running' })
      store.setNodeStatus('a', 'recoverable')
      store.addNodeResult('a', image('delivered'))
    })).toEqual([['a', 'error', 'old'], ['a', 'success', 'delivered']])
  })

  it('waits for final layout, skips stale or hidden results and prioritizes the new output card', () => {
    const source = card('controller')
    const child = { ...card('output'), meta: { cthinkParentId: source.id } }
    const workflow = { ...card('workflow'), meta: { comfyuiOutputKey: 'run:1' } }
    const nodes = [source, child, workflow, card('removed'), card('hidden'), card('replaced')]
    const before = nodes.map(node => ({ ...node, result: undefined, status: node.meta ? 'idle' as const : 'running' as const }))
    const results = petResults({ nodes, persistRevision: 2, transientProgressRevision: 0 },
      { nodes: before.reverse(), persistRevision: 1, transientProgressRevision: 0 })
    expect(results).toHaveLength(6)
    const pending = new Map(results.map(node => [node.id, node]))
    const current = [child, source, workflow, card('hidden'), { ...card('replaced'), result: image('another') }]
    const visible = visiblePetResults(pending, current, id => id !== 'hidden')
    expect([...visible].map(node => node.id)).toEqual(['output', 'workflow'])
  })
})
