import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  createProjectCanvas,
  hydrateProjectCanvases,
  releaseProjectCanvases,
  serializeProjectCanvases,
  switchProjectCanvas,
  useProjectCanvasStore as projects,
} from '../../project/projectCanvasStore'
import { createDefaultWorkbenchProjectPayload } from '../../project/projectRecordSchema'
import { applyAssistantSceneRequest } from '../../project/assistantSceneCanvas'
import { clearHistory } from '../events/canvasUndoJournal'
import { useGenerationCanvasStore as canvas } from './generationCanvasStore'
import { finishNewNodes, getNewNodeNotice, newNodeIds, trackNodeCreations } from './nodeCreationNotices'

const graph = canvas.getState
const project = 'highlight-fixture'
const active = () => projects.getState().activeCanvasId
const ids = () => [...newNodeIds(project, active())]
let disconnect: () => void
beforeEach(() => {
  graph().restoreSnapshot(hydrateProjectCanvases(project, createDefaultWorkbenchProjectPayload()))
  disconnect = trackNodeCreations()
})
afterEach(() => {
  disconnect()
  releaseProjectCanvases()
  clearHistory()
})

describe('new node highlights stay outside the document', () => {
  it('accumulates synchronous insertions and removes only the acknowledged notice', () => {
    const detachSecondView = trackNodeCreations()
    const a = graph().addNode({ kind: 'video', select: false })
    const b = graph().addNode({ kind: 'image', select: false })
    detachSecondView()
    expect(ids()).toEqual([a.id, b.id])
    const snapshot = graph().readDocumentSnapshot()
    const rev = graph().persistRevision
    const notice = getNewNodeNotice(project, active(), a.id)!
    notice.elapsed = 1234
    expect(JSON.stringify(serializeProjectCanvases())).not.toContain('"elapsed":1234')
    finishNewNodes(project, active(), new Map([[a.id, notice]]))
    expect(ids()).toEqual([b.id])
    expect(graph().readDocumentSnapshot()).toEqual(snapshot)
    expect(graph().persistRevision).toBe(rev)
    expect(graph().selectedNodeIds).toEqual([])
    graph().undo()
    graph().redo()
    expect(ids()).toEqual([])
  })

  it('clears deletions and errors even if the graph and save arrive in different updates', () => {
    const a = graph().addNode({ kind: 'text' })
    const b = graph().addNode({ kind: 'image' })
    canvas.setState({ nodes: graph().nodes.filter((n) => n.id !== a.id) })
    expect(ids()).toEqual([b.id])
    graph().updateNode(b.id, { status: 'error' })
    expect(ids()).toEqual([])
  })

  it('keeps elapsed time with its own scene even for identical node ids, and clears it on reopen', () => {
    const a = graph().addNode({ kind: 'text' })
    const original = active()
    const notice = getNewNodeNotice(project, original, a.id)!
    notice.elapsed = 750
    createProjectCanvas('1-2')
    expect(ids()).toEqual([])
    graph().applyExternalGraph({ ...graph().readSnapshot(), nodes: [a] })
    expect(getNewNodeNotice(project, active(), a.id)?.elapsed).toBe(0)
    finishNewNodes(project, active(), new Map([[a.id, notice]]))
    expect(ids()).toEqual([a.id])
    switchProjectCanvas(original)
    expect(getNewNodeNotice(project, active(), a.id)?.elapsed).toBe(750)
    expect(newNodeIds('different-project', active()).size).toBe(0)
    const saved = { ...createDefaultWorkbenchProjectPayload(), ...serializeProjectCanvases() }
    releaseProjectCanvases()
    graph().restoreSnapshot(hydrateProjectCanvases(project, saved))
    expect(graph().nodes.some((n) => n.id === a.id)).toBe(true)
    expect(ids()).toEqual([])
  })

  it('remembers assistant creation in an unopened scene without flagging the transferred node', () => {
    const initial = active()
    const moved = graph().addNode({ kind: 'video' })
    applyAssistantSceneRequest(project, initial, {
      action: 'place',
      scene: '1-2',
      nodeIds: [moved.id],
      drafts: [{ key: 'one', title: 'Draft', prompt: 'sky' }],
    })
    expect(ids()).toEqual([])
    const arrival = projects.getState().transientSceneCreations![0]
    expect(arrival.nodeIds).toHaveLength(1)
    switchProjectCanvas(arrival.canvasId)
    expect(ids()).toEqual(arrival.nodeIds)
    expect(ids()).not.toContain(moved.id)
  })
})
