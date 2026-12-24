import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CreationCanvasAction } from '../../../../electron/shared/creationAgent'
import { setDesktopActiveProjectId } from '../../../desktop/activeProject'
import { setCanvasEventSinkForTests, type CanvasShadowEvent } from '../../generationCanvas/events/canvasEventEmitter'
import { clearHistory } from '../../generationCanvas/events/canvasUndoJournal'
import type { GenerationCanvasNode } from '../../generationCanvas/model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import { useProjectCanvasStore } from '../../project/projectCanvasStore'
import { revealScriptNode } from '../createNodeFromSelection'
import { beginCreationProjectSwitch } from '../creationBackgroundTurn'
import { createCanvasSession } from './canvasAgent'

vi.mock('../createNodeFromSelection', () => ({ revealScriptNode: vi.fn() }))

const state = useGenerationCanvasStore.getState
const projectId = 'project-id'
const canvasId = 'canvas-id'
const session = () => createCanvasSession(projectId)
const node = (id: string, values: Partial<GenerationCanvasNode> = {}): GenerationCanvasNode => ({
  id, kind: 'image', title: id, prompt: 'Secret ' + id, categoryId: 'shots', status: 'idle',
  meta: { vendorToken: 'never-read' }, position: { x: 300, y: 20 }, ...values,
})
const draft: CreationCanvasAction = { type: 'create', kind: 'image', title: 'Station', prompt: 'Fog', ref: 'frame' }

beforeEach(() => {
  setDesktopActiveProjectId(projectId)
  const snapshot = { nodes: [node('a', { shotIndex: 5 }), node('b', { locked: true })], edges: [], groups: [] }
  useProjectCanvasStore.setState({
    projectId, activeCanvasId: canvasId, canvases: [{ id: canvasId, name: '1-1', createdAt: 0, updatedAt: 1, snapshot }],
  })
  state().restoreSnapshot(snapshot)
})

afterEach(() => {
  setCanvasEventSinkForTests(null)
  clearHistory()
  useProjectCanvasStore.setState(useProjectCanvasStore.getInitialState())
  useGenerationCanvasStore.setState(useGenerationCanvasStore.getInitialState())
  setDesktopActiveProjectId('')
  vi.clearAllMocks()
})

describe('creation agent · reads', () => {
  it('does not require a canvas or an installed helper to start a regular chat', () => {
    useProjectCanvasStore.setState({ canvases: [], projectId: '' })
    const turn = session()
    expect(turn.canvasId).toBe('')
    expect(turn.local('想三个有悬念的电影开场')).toBeUndefined()
    expect(() => turn.read({ kind: 'summary' })).toThrow()
    expect(() => turn.local('在画布上新建一个图片节点')).toThrow()
  })

  it('returns only requested text, never raw results, URLs or provider metadata', () => {
    state().selectNode('a')
    const turn = session()
    const overview = turn.read({ kind: 'summary' })
    expect(overview).toMatchObject({ canvasId, canvasName: '1-1', nodeCount: 2, edgeCount: 0, selectedNodeIds: ['a'] })
    expect(overview.nodes?.[0]).not.toHaveProperty('prompt')
    const selected = turn.read({ kind: 'nodes' })
    expect(selected.nodes).toMatchObject([{ id: 'a', prompt: 'Secret a' }])
    expect(turn.read({ kind: 'nodes', search: 'b' }).nodes).toMatchObject([{ id: 'b', locked: true, prompt: 'Secret b' }])
    expect(turn.read({ kind: 'nodes', search: '5' }).nodes).toMatchObject([{ id: 'a', shotIndex: 5 }])
    expect(turn.read({ kind: 'nodes', nodeIds: ['missing'] }).nodes).toEqual([])
    expect(JSON.stringify([overview, selected])).not.toContain('never-read')
    expect(() => turn.read({ kind: 'nodes', nodeIds: [] })).toThrow()
    expect(() => turn.read({ kind: 'nodes', nodeIds: Array(13).fill('x') })).toThrow()
  })

  it('keeps embedded project asset URLs out of prompt excerpts and does not rewrite their links', () => {
    state().restoreSnapshot({ nodes: [node('a', { prompt: '@[asset:file%3A%2F%2Fprivate.png] close up' })], edges: [], groups: [] })
    const turn = session()
    const result = turn.read({ kind: 'nodes', nodeIds: ['a'] })
    expect(result.nodes?.[0].prompt).toContain('close up')
    expect(JSON.stringify(result)).not.toContain('private.png')
    expect(() => turn.preview({ canvasId, actions: [{ type: 'update', nodeId: 'a', prompt: 'Rewrite' }] })).toThrow()
  })

  it('rejects an inactive project and a mid-switch canvas, even with matching canvas IDs', () => {
    const turn = session()
    const finish = beginCreationProjectSwitch()
    try {
      expect(() => turn.read({ kind: 'summary' })).toThrow()
    } finally { finish() }
    setDesktopActiveProjectId('other')
    expect(() => turn.read({ kind: 'summary' })).toThrow()
    expect(() => turn.preview({ canvasId, actions: [draft] })).toThrow()
  })
})

describe('creation agent · one confirmed, reversible canvas operation', () => {
  it('previews without side effects and commits drafts, edits and links together without generating', () => {
    const turn = session()
    const events: CanvasShadowEvent[] = []
    setCanvasEventSinkForTests(batch => events.push(...batch))
    const before = state().readDocumentSnapshot()
    turn.read({ kind: 'summary' })
    const actions: CreationCanvasAction[] = [
      { type: 'create', kind: 'text', title: 'Beat', prompt: 'The train stops.', ref: 'beat' },
      { ...draft }, { type: 'create', kind: 'video', title: 'Train', prompt: 'Pan right.', ref: 'clip' },
      { type: 'connect', source: 'beat', target: 'frame' },
      { type: 'connect', source: 'frame', target: 'clip' },
      { type: 'update', nodeId: 'a', prompt: 'Dawn' }, { type: 'focus', nodeId: 'clip' },
    ]
    const preview = turn.preview({ canvasId, actions })
    expect(preview.rows).toHaveLength(actions.length)
    expect(state().readDocumentSnapshot()).toEqual(before)
    expect(events).toHaveLength(0)
    expect(revealScriptNode).not.toHaveBeenCalled()
    actions.splice(0)
    const applied = preview.apply()
    const [text, image, video] = state().nodes.slice(2)
    expect(text.contentJson?.content).toMatchObject([{ type: 'paragraph', content: [{ text: 'The train stops.' }] }])
    expect(image.shotIndex).toBe(6)
    expect(video.shotIndex).toBe(7)
    expect(text.position).not.toEqual(image.position)
    expect(state().nodes[0].prompt).toBe('Dawn')
    expect(state().nodes[1]).toEqual(before.nodes[1])
    expect(state().nodes.slice(2).every(n => n.status === 'idle' && !n.runs?.length && n.categoryId === 'shots')).toBe(true)
    expect(state().edges).toMatchObject([
      { source: text.id, target: image.id }, { source: image.id, target: video.id, mode: 'first_frame' },
    ])
    expect(events).toMatchObject([{ source: 'agent', type: 'canvas.snapshot.restored' }])
    expect(revealScriptNode).toHaveBeenCalledWith(projectId, canvasId, video.id)
    expect(() => preview.apply()).toThrow()
    expect(applied.undo).toBeTypeOf('function')
    applied.undo!()
    expect(state().readDocumentSnapshot()).toEqual(before)
    expect(() => applied.undo!()).toThrow()
    state().redo()
    expect(state().nodes).toHaveLength(5)
  })

  it('does not modify a node by a guessed ID, after a project switch or after a change since reading', () => {
    const turn = session()
    const request = { canvasId, actions: [{ type: 'update', nodeId: 'a', prompt: 'Changed' } as const] }
    expect(() => turn.preview(request)).toThrow()
    turn.read({ kind: 'summary' })
    const preview = turn.preview(request)
    useProjectCanvasStore.setState({ activeCanvasId: 'other' })
    expect(() => preview.apply()).toThrow()
    useProjectCanvasStore.setState({ activeCanvasId: canvasId })
    state().updateNodePrompt('a', 'Local edit')
    expect(() => preview.apply()).toThrow()
    expect(() => turn.preview(request)).toThrow()
    expect(state().nodes[0].prompt).toBe('Local edit')
  })

  it('keeps a pending draft valid through progress notifications and can reveal its result', () => {
    const run = state().appendNodeRun('a', { status: 'running', taskId: 'render' })
    state().setNodeProgress('a', { runId: run.id, taskId: 'render', percent: 5 })
    const turn = session()
    turn.read({ kind: 'summary' })
    const preview = turn.preview({ canvasId, actions: [draft] })
    state().setNodeProgress('a', { runId: run.id, taskId: 'render', percent: 10 })
    const result = preview.apply()
    expect(state().nodes[0]).toMatchObject({ status: 'running', progress: { percent: 10 } })
    result.reveal!()
    expect(revealScriptNode).toHaveBeenCalledWith(projectId, canvasId, state().nodes.at(-1)?.id)
    useProjectCanvasStore.setState({ activeCanvasId: 'other' })
    expect(() => result.reveal!()).toThrow()
  })

  it('refuses delayed undo after unrelated edits or after switching project', () => {
    const undo = session().preview({ canvasId, actions: [draft] }).apply().undo!
    setDesktopActiveProjectId('other')
    expect(() => undo()).toThrow()
    setDesktopActiveProjectId(projectId)
    state().addNode({ kind: 'text', prompt: 'My edit' })
    expect(() => undo()).toThrow()
    expect(state().nodes.at(-1)?.prompt).toBe('My edit')
  })

  it('rejects unsupported or unsafe batches before applying any part of them', () => {
    const turn = session()
    turn.read({ kind: 'summary' })
    const before = state().readDocumentSnapshot()
    const unsafe = [
      { type: 'delete', nodeId: 'a' }, { type: 'generate', nodeId: 'a' },
      { ...draft, ref: 'a' }, { ...draft, ref: 'frame' }, { ...draft, ref: 'other', run: true },
      { type: 'connect', source: 'a', target: 'b' }, { type: 'connect', source: 'missing', target: 'a' },
      { type: 'update', nodeId: 'b', prompt: 'Locked' }, { type: 'update', nodeId: 'a', prompt: '' },
      { type: 'update', nodeId: 'a', prompt: '@[asset:unsafe]' }, { type: 'connect', source: 'a', target: 'a' },
    ]
    for (const action of unsafe) {
      expect(() => turn.preview({ canvasId, actions: [draft, action as CreationCanvasAction] })).toThrow()
    }
    expect(() => turn.preview({ canvasId: 'other', actions: [draft] })).toThrow()
    expect(() => turn.preview({ canvasId, actions: [
      draft, { type: 'connect', source: 'a', target: 'frame' }, { type: 'connect', source: 'frame', target: 'a' },
    ] })).toThrow()
    expect(state().readDocumentSnapshot()).toEqual(before)
  })

  it('reads and replaces the visible text document while preserving any independent writing instruction', () => {
    state().restoreSnapshot({ nodes: [node('text', { kind: 'text', prompt: 'Polish this', contentJson: {
      type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Original' }] }],
    } })], edges: [], groups: [] })
    const turn = session()
    const query = { kind: 'nodes' as const, nodeIds: ['text'] }
    expect(turn.read(query).nodes?.[0].prompt).toBe('Original')
    const prompt = '夜幕降临。\n车站空无一人。'
    turn.preview({ canvasId, actions: [{ type: 'update', nodeId: 'text', prompt }] }).apply()
    expect(state().nodes[0].prompt).toBe('Polish this')
    expect(state().nodes[0].contentJson?.content).toHaveLength(2)
    expect(session().read(query).nodes?.[0].prompt).toBe(prompt)
  })

  it('protects in-flight and formatted nodes', () => {
    state().applyExternalGraph({ nodes: [node('a', { status: 'running' }), node('text', {
      kind: 'text', contentJson: { type: 'doc', content: [{ type: 'heading' }] },
    })], edges: [], groups: [] })
    const turn = session()
    turn.read({ kind: 'summary' })
    for (const nodeId of ['a', 'text']) {
      expect(() => turn.preview({ canvasId, actions: [{ type: 'update', nodeId, prompt: 'Other' }] })).toThrow()
    }
  })
})

describe('creation agent · offline canvas commands', () => {
  it('answers counts locally without opening a preview', () => {
    expect(session().local('画布上有几个节点？')).toEqual({ text: expect.stringContaining('2') })
    expect(session().local('how many video nodes are on the canvas?')).toEqual({ text: expect.stringContaining('0') })
  })
  it.each([
    ['在画布上新建一个图片节点', 'image', ''], ['创建一个空白图片节点', 'image', ''],
    ['Create an image node on the canvas', 'image', ''], ['创建一个视频节点，提示词为慢慢推近', 'video', '慢慢推近'],
    ['新建一个文本节点，内容是下雨了。\n快走。', 'text', '下雨了。\n快走。'],
  ])('requires confirmation for %s', (command, kind, prompt) => {
    const result = session().local(command)
    expect(state().nodes).toHaveLength(2)
    result?.preview?.apply()
    expect(state().nodes.at(-1)).toMatchObject({ kind, prompt, status: 'idle' })
  })
  it.each(['不要创建一个图片节点', '创建一个图片节点并生成', '怎么新建一个图片节点？', '写一段台词“画布上有几个节点”'])(
    'leaves ordinary conversation or compound requests untouched: %s', message => {
      expect(session().local(message)).toBeUndefined()
    },
  )
  it('handles an explicit selection request, without a graph write for focus alone', () => {
    expect(session().local('定位到选中的节点')?.preview).toBeUndefined()
    state().selectNode('a')
    expect(session().local('定位到选中的节点')?.preview?.apply()).toEqual({})
    expect(revealScriptNode).toHaveBeenCalledWith(projectId, canvasId, 'a')
    expect(state().canUndo).toBe(false)
    session().local('把选中的节点提示词改为雪天')?.preview?.apply()
    expect(state().nodes[0].prompt).toBe('雪天')
    session().local('Set the selected node prompt to clear skies')?.preview?.apply()
    expect(state().nodes[0].prompt).toBe('clear skies')
  })
})
