import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { DramaVideoAsset } from '../../../../electron/shared/drama/videoAssetDirectory'
import { syncClassifiedDramaAssets } from '../../dramaAssets/classifiedDramaAssets'
import { deliverMusicToCanvas } from '../../music/musicCanvasDelivery'
import { applyAssistantSceneRequest } from '../../project/assistantSceneCanvas'
import {
  createProjectCanvas,
  hydrateProjectCanvases,
  releaseProjectCanvases,
  serializeProjectCanvases,
  switchProjectCanvas,
  useProjectCanvasStore,
} from '../../project/projectCanvasStore'
import { createDefaultWorkbenchProjectPayload } from '../../project/projectRecordSchema'
import { setCanvasEventSinkForTests } from '../events/canvasEventEmitter'
import { clearHistory } from '../events/canvasUndoJournal'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { captureGenerationOrigin, generationRunTarget } from '../runner/generationOwner'
import { runProjectAssetHealthCheck } from '../runner/projectAssetHealthCheck'
import { useGenerationCanvasStore } from './generationCanvasStore'

const graph = useGenerationCanvasStore.getState
const project = useProjectCanvasStore.getState
const projectId = 'node-creation-test'
const node = (id: string): GenerationCanvasNode => ({
  id,
  title: id,
  kind: 'image',
  categoryId: 'shots',
  status: 'idle',
  position: { x: 0, y: 0 },
})
const image = (id: string) => ({ id, type: 'image' as const, createdAt: 1, url: 'file:///' + id + '.png' })
const snapshot = (...nodes: GenerationCanvasNode[]) => ({ nodes, edges: [], groups: [] })

let stop: () => void
let batches: string[][]
beforeEach(() => {
  graph().restoreSnapshot(hydrateProjectCanvases(projectId, createDefaultWorkbenchProjectPayload()))
  batches = []
  stop = useGenerationCanvasStore.subscribe((next, before) => {
    if (next.transientCreatedNodeIds !== before.transientCreatedNodeIds && next.transientCreatedNodeIds.length)
      batches.push(next.transientCreatedNodeIds)
  })
})

afterEach(() => {
  stop()
  setCanvasEventSinkForTests(null)
  releaseProjectCanvases()
  clearHistory()
})

describe('canvas creation signals', () => {
  it('reports synchronous insertions and genuine copies without extra edits, selection or persistence', () => {
    const events: string[] = []
    setCanvasEventSinkForTests((rows) => events.push(JSON.stringify(rows)))
    const revision = graph().persistRevision
    const one = graph().addNode({ kind: 'text', select: false })
    const two = graph().addNode({ kind: 'video', select: false })
    expect(graph().selectedNodeIds).toEqual([])
    expect(graph().persistRevision).toBe(revision + 2)
    const duplicate = graph().duplicateNodeWithConnections(one.id)!
    const group = graph().duplicateNodesWithConnections([one.id, two.id])
    const retry = graph().duplicateNodeForRegeneration(two.id)!
    const otherCategory = graph().copyNodeToCategory(one.id, 'cast')!
    graph().reassignNodeCategory(otherCategory.id, 'scene')
    graph().updateNode(one.id, { title: 'edited' })
    expect(batches).toEqual([
      [one.id],
      [two.id],
      [duplicate.id],
      group.map((item) => item.id),
      [retry.id],
      [otherCategory.id],
    ])
    expect(events.length).toBeGreaterThan(0)
    for (const value of [
      events.join(''),
      JSON.stringify(graph().readSnapshot()),
      JSON.stringify(serializeProjectCanvases()),
    ])
      expect(value).not.toContain('transientCreatedNodeIds')
  })

  it('counts pasted copies but excludes the first paste after cutting', () => {
    graph().restoreSnapshot(snapshot(node('a'), node('b')))
    graph().selectNodes(['a', 'b'])
    graph().cutSelectedNodes()
    graph().pasteNodes()
    expect(graph().nodes).toHaveLength(2)
    expect(batches).toEqual([])
    graph().pasteNodes()
    const repeated = graph().selectedNodeIds
    graph().copySelectedNodes()
    graph().pasteNodes(undefined, 'cast')
    expect(batches).toEqual([repeated, graph().selectedNodeIds])
    expect(graph().nodes.filter((item) => item.categoryId === 'cast')).toHaveLength(2)
  })

  it('compares live assistant IDs after normalization, including equal-size replacements and reorders', () => {
    const drafts = Array.from({ length: 100 }, (_, index) => node('draft-' + index))
    graph().applyExternalGraph(snapshot(...drafts))
    graph().applyExternalGraph(snapshot(...drafts.slice().reverse()))
    graph().applyExternalGraph(snapshot(node('  new  '), ...drafts.slice(1)))
    graph().undo()
    graph().redo()
    expect(batches).toEqual([drafts.map((item) => item.id), ['new']])
  })

  it('ignores hydration, event replay and undo compensation but recognizes new material with fixed IDs', () => {
    graph().restoreSnapshot(snapshot(node('a')))
    graph().applyEventTail([{ type: 'canvas.node.added', payload: { node: node('b') } }])
    graph().restoreGraph([node('c')], [])
    expect(graph().nodes.map((item) => item.id)).toEqual(['a', 'b', 'c'])
    graph().restoreGraph([node('c'), node('d')], [], { origin: 'creation' })
    graph().restoreGraph([node('d')], [], { origin: 'creation' })
    graph().restoreSnapshot(snapshot(node('old')))
    expect(graph().transientCreatedNodeIds).toEqual([])
    expect(batches).toEqual([['d']])
  })

  it('distinguishes manual splits and new batches from opening-time repairs and existing mirrors', async () => {
    const history = [image('a'), image('b'), image('c')]
    const stack = { ...node('stack'), result: history[0], history, status: 'success' as const }
    graph().restoreSnapshot(snapshot({ ...stack, categoryId: 'cast' }))
    await runProjectAssetHealthCheck(projectId)
    expect(graph().nodes).toHaveLength(3)
    expect(batches).toEqual([])
    graph().restoreSnapshot(snapshot(stack, { ...node('source'), categoryId: 'cast' }))
    const split = graph().splitNodeImageResults('stack')
    expect(split).toHaveLength(3)
    const mirror = graph().applyVisualTagWithCategoryMirrors(['stack'], 'character', 'cast')
    expect(mirror).toHaveLength(1)
    graph().applyVisualTagWithCategoryMirrors(['stack'], 'character', 'cast')
    graph().addNodeResult('source', { ...history[0], batchResults: history.slice(1) })
    const generated = graph().nodes.filter((item) => item.derivedFrom === 'source')
    expect(generated).toHaveLength(2)
    expect(batches).toEqual([split.slice(1), mirror, generated.map((item) => item.id)])
  })

  it('marks drafts in their destination without marking transfers, retries or scene switches', () => {
    graph().restoreSnapshot(snapshot(node('move'), node('next')))
    const source = project().activeCanvasId
    const request = {
      action: 'place' as const,
      scene: '1-2',
      nodeIds: ['move'],
      drafts: [{ key: 'one', title: 'New', prompt: 'blue' }],
    }
    applyAssistantSceneRequest(projectId, source, request)
    const [background] = project().transientSceneCreations!
    expect(background.nodeIds).toHaveLength(1)
    expect(background.nodeIds).not.toContain('move')
    applyAssistantSceneRequest(projectId, source, request)
    expect(project().transientSceneCreations?.[0]).toBe(background)
    expect(switchProjectCanvas(background.canvasId)).toBe(true)
    expect(batches).toEqual([])
    applyAssistantSceneRequest(projectId, source, {
      ...request,
      nodeIds: ['next'],
      drafts: [...request.drafts, { key: 'two', title: 'Newer', prompt: 'gold' }],
    })
    expect(batches).toEqual([[graph().nodes.find((item) => item.title === 'Newer')!.id]])
    expect(JSON.stringify(serializeProjectCanvases())).not.toContain('transientSceneCreation')
    releaseProjectCanvases()
    expect(project().transientSceneCreations).toBeUndefined()
  })

  it('distinguishes new library publications on multiple scenes from opening repairs and old card updates', async () => {
    const first = project().activeCanvasId
    const second = createProjectCanvas('1-2').id
    const active = createProjectCanvas('1-3').id
    const asset = (id: string, scene: string): DramaVideoAsset => ({
      id,
      name: id,
      category: 'character',
      aliases: [],
      sceneIds: [],
      canvasIds: [scene],
      fromBreakdown: true,
      finalImageUrl: 'oxlyc-local://asset/' + projectId + '/.oxlyc/drama-media/' + id + '.png',
    })
    const old = asset('old', active)
    await syncClassifiedDramaAssets(projectId, [old], () => false)
    expect(graph().nodes).toHaveLength(1)
    expect(batches).toEqual([])
    const cards = [old, asset('a', first), asset('b', second), asset('c', active)]
    await syncClassifiedDramaAssets(projectId, cards, () => false, new Set([old.id]))
    expect(graph().nodes).toHaveLength(2)
    expect(batches).toEqual([[graph().nodes[1].id]])
    const changes = project().transientSceneCreations
    expect(changes).toEqual(
      [first, second].map((canvasId) => ({
        canvasId,
        nodeIds: project()
          .canvases.find((scene) => scene.id === canvasId)!
          .snapshot.nodes.map((node) => node.id),
      })),
    )
    expect(changes?.every((change) => change.nodeIds.length === 1)).toBe(true)
    await syncClassifiedDramaAssets(projectId, cards, () => false, new Set(cards.map((card) => card.id)))
    expect(project().transientSceneCreations).toBe(changes)
    expect(batches).toHaveLength(1)
  })

  it('keeps music and background multi-track arrivals on their origin scene and ignores retries', () => {
    graph().restoreSnapshot(snapshot({ ...node('audio'), kind: 'audio' }))
    const origin = captureGenerationOrigin('audio')
    createProjectCanvas('1-2')
    const delivery = {
      id: 'song',
      target: { projectId, canvasId: origin.canvasId, canvasName: '1-1', categoryId: 'audio' },
      asset: { id: 'asset', name: 'Song', data: { url: 'file:///song.wav', relativePath: 'song.wav' } },
    }
    deliverMusicToCanvas(delivery)
    const music = project().transientSceneCreations
    expect(music).toEqual([{ canvasId: origin.canvasId, nodeIds: ['music-song'] }])
    deliverMusicToCanvas(delivery)
    const target = generationRunTarget(origin, 'audio')
    target.status('running')
    expect(project().transientSceneCreations).toBe(music)
    const result = {
      type: 'audio' as const,
      id: 'vocals',
      url: 'file:///song-1.wav',
      createdAt: 2,
      raw: { elevenLabsMode: 'stems' },
      batchResults: [{ type: 'audio' as const, id: 'bass', url: 'file:///song-2.wav', createdAt: 2 }],
    }
    target.complete(result)
    const [tracks] = project().transientSceneCreations!
    expect(tracks.canvasId).toBe(origin.canvasId)
    expect(tracks.nodeIds).toHaveLength(2)
    target.complete(result)
    expect(project().transientSceneCreations?.[0]).toBe(tracks)
    expect(batches).toEqual([])
  })
})
