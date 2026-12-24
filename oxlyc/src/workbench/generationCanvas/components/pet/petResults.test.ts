import { describe, expect, it } from 'vitest'
import type { GenerationCanvasNode, GenerationNodeResult } from '../../model/generationCanvasTypes'
import { generationMediaResults, visibleGenerationResults } from '../../model/generationResults'
import { useGenerationCanvasStore as canvas } from '../../store/generationCanvasStore'
import { petResults, visiblePetResults } from './petResults'

const image = (id: string): GenerationNodeResult => ({ id, type: 'image', url: `/${id}.png`, createdAt: 1 })
const card = (id: string): GenerationCanvasNode => ({
  id, kind: 'image', title: id, categoryId: 'cast', position: { x: 0, y: 0 },
  result: image('old'), status: 'success',
})
const restore = (nodes: GenerationCanvasNode[]) => canvas.getState().restoreSnapshot({ nodes, edges: [], groups: [] })

function capture(run: () => void, detect = petResults) {
  const hits: GenerationCanvasNode[] = []
  const unsubscribe = canvas.subscribe((state, previous) => hits.push(...detect(state, previous)))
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

describe('live media arrivals', () => {
  it('lights each new split image, never siblings from an older attempt or a failed download', () => {
    restore([{ ...card('a'), history: [image('old'), image('prior')] }])
    const store = canvas.getState()
    const hits = capture(() => {
      const reactions = capture(() => {
        store.appendNodeRun('a', { status: 'running' })
        store.addNodeResult('a', {
          ...image('first'),
          batchResults: [image('second'), { ...image('failed'), downloadStatus: 'failed' }, image('third')],
        })
        store.splitNodeImageResults('a')
      })
      expect(reactions).toEqual([['a', 'success', 'first']])
    }, generationMediaResults)
    expect(hits.map(hit => hit[2])).toEqual(['first', 'second', 'third'])
    expect(new Set(hits.map(hit => hit[0])).size).toBe(3)
  })

  it('keeps the successful sibling even when the primary image failed to download', () => {
    restore([card('a')])
    const store = canvas.getState()
    const hits = capture(() => {
      store.appendNodeRun('a', { status: 'running' })
      store.addNodeResult('a', { ...image('failed'), downloadStatus: 'failed', batchResults: [image('ready')] })
    }, generationMediaResults)
    expect(hits.map(hit => hit[2])).toEqual(['ready'])
  })

  it('shows each ElevenLabs track once, preferring its own card to the controller', () => {
    restore([{ ...card('source'), kind: 'audio' }])
    const store = canvas.getState()
    const pending = new Map<string, GenerationCanvasNode>()
    const unsubscribe = canvas.subscribe((state, before) => {
      for (const node of generationMediaResults(state, before)) pending.set(node.id, node)
    })
    try {
      store.appendNodeRun('source', { status: 'running' })
      store.addNodeResult('source', {
        ...image('voice'), type: 'audio', url: '/voice.mp3', raw: { elevenLabsMode: 'stems' },
        batchResults: [{ ...image('drums'), type: 'audio', url: '/drums.mp3' }],
      })
    } finally { unsubscribe() }
    const visible = [...visibleGenerationResults(pending, canvas.getState().nodes, () => true)]
    expect(visible.map(node => node.meta?.stemResultId)).toEqual(['voice', 'drums'])
  })

  it('ignores loaded batches, re-layout on open, copies, pasted results, and live run replay via undo/redo', () => {
    const store = canvas.getState()
    const start = store.transientHistoryRevision
    const hits = capture(() => {
      restore([{ ...card('a'), history: [image('old'), image('prior')] }])
      store.splitNodeImageResults('a', { layout: 'auto', preserveHistory: true })
      store.copySelectedNodes(['a'])
      store.pasteNodes()
      store.duplicateNodeWithConnections('a')
      store.appendNodeRun('a', { status: 'running' })
      store.updateNode('a', { title: 'Renamed while waiting' })
      store.addNodeResult('a', image('live'))
      store.undo()
      expect(canvas.getState().nodes.find(node => node.id === 'a')?.status).toBe('running')
      store.redo()
      expect(canvas.getState().nodes.find(node => node.id === 'a')?.result?.id).toBe('live')
      restore([card('a')])
    }, generationMediaResults)
    expect(hits).toEqual([['a', 'success', 'live']])
    expect(canvas.getState().transientHistoryRevision).toBe(start + 4)
    expect(store.readDocumentSnapshot()).not.toHaveProperty('transientHistoryRevision')
  })

  it('accepts playable audio, recovered video and provider outputs, excluding text, models, imports and errors', () => {
    restore(['a', 'b', 'c'].map(card))
    const store = canvas.getState()
    const hits = capture(() => {
      store.appendNodeRun('a', { status: 'queued' })
      store.addNodeResult('a', { ...image('voice'), type: 'audio', url: '/voice.mp3' })
      store.appendNodeRun('b', { status: 'running' })
      store.setNodeStatus('b', 'recoverable')
      store.addNodeResult('b', { ...image('movie'), type: 'video', url: '/movie.mp4' })
      store.appendNodeRun('c', { status: 'running' })
      store.setNodeStatus('c', 'error', 'failed')
      for (const type of ['text', 'model3d', 'image'] as const) {
        const created = store.addNode({ kind: 'asset', meta: { comfyuiOutputKey: type } })
        store.addNodeResult(created.id, { ...image(type), type })
      }
      const generated = store.addNode({ kind: 'video', meta: { libtvVideoResultJobId: 'job' } })
      store.updateNode(generated.id, { status: 'success', result: { ...image('job'), type: 'video', url: '/job.mp4' } })
      const imported = store.addNode({ kind: 'asset' })
      store.updateNode(imported.id, { status: 'success', result: image('uploaded') })
    }, generationMediaResults)
    expect(hits.map(hit => hit[2])).toEqual(['voice', 'movie', 'image', 'job'])
  })

  it('celebrates a recovered download only when the asset first becomes available', () => {
    restore([card('a')])
    const store = canvas.getState()
    const failed = { ...image('new'), downloadStatus: 'failed' as const }
    const hits = capture(() => {
      store.appendNodeRun('a', { status: 'running' })
      store.addNodeResult('a', failed)
      for (const result of [failed, image('new'), image('new')]) {
        store.updateNode('a', { status: 'running', progress: { phase: 'downloading', updatedAt: 1 } })
        store.updateNode('a', { status: 'success', result, progress: undefined })
      }
    }, generationMediaResults)
    expect(hits).toEqual([['a', 'success', 'new']])
  })

  it('reuses one immutable transition across subscribers and selects the actual C-Think output', () => {
    const controller = card('source')
    const output = { ...card('output'), meta: { cthinkParentId: controller.id } }
    const state = { nodes: [controller, output], persistRevision: 2, transientProgressRevision: 0 }
    const before = { ...state, persistRevision: 1, nodes: [
      { ...controller, status: 'running' as const, result: undefined },
      { ...output, status: 'idle' as const, result: undefined },
    ] }
    const hits = generationMediaResults(state, before)
    expect(petResults(state, before)).toEqual(hits)
    expect(generationMediaResults(state, before)).toBe(hits)
    const pending = new Map(hits.map(node => [node.id, node]))
    expect([...visibleGenerationResults(pending, state.nodes, () => true)]).toEqual([output])
  })
})
