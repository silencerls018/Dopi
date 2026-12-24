import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useWorkbenchStore } from '../../workbenchStore'
import { createDefaultTimeline } from '../../timeline/timelineMath'
import { useToastStore } from '../../../ui/toast'
import { encodeMention } from '../../assets/promptMentions'
import { setCanvasEventSinkForTests, type CanvasShadowEvent } from '../events/canvasEventEmitter'
import { applyCanvasEvent } from '../events/canvasEventReducer'
import type { GenerationCanvasNode, NodeGroup } from '../model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { deleteCanvasSelection } from './deleteCanvasSelection'

const state = useGenerationCanvasStore.getState
const snapshot = () => state().readDocumentSnapshot()
const ids = () => state().nodes.map(n => n.id)
const node = (id: string, props: Partial<GenerationCanvasNode> = {}): GenerationCanvasNode => ({
  id, kind: 'image', title: id, categoryId: 'shots', position: { x: 0, y: 0 }, ...props,
})
const group = (id: string, nodeIds: string[], props: Partial<NodeGroup> = {}): NodeGroup => ({
  id, nodeIds, name: id, categoryId: 'shots', createdAt: 1, updatedAt: 1, ...props,
})

beforeEach(() => {
  useWorkbenchStore.setState({ activeCategoryId: 'shots' })
  vi.spyOn(useToastStore.getState(), 'push').mockReturnValue('test')
})

afterEach(() => {
  setCanvasEventSinkForTests(null)
  vi.restoreAllMocks()
  useWorkbenchStore.setState({ activeCategoryId: 'shots', timeline: createDefaultTimeline() })
})

it.each([false, true])('explains canvas-only audio deletion and its timeline impact (linked=%s)', linked => {
  const url = 'oxlyc-local://asset/p/assets/recording.wav'
  const result = { id: 'recording', type: 'audio' as const, url, createdAt: 1 }
  state().restoreSnapshot({ nodes: [node('a', { kind: 'audio', result })], edges: [], groups: [] })
  const timeline = createDefaultTimeline()
  timeline.tracks[0].clips = [{
    id: 'clip', sourceNodeId: linked ? 'a' : 'another', type: 'audio', label: 'recording', url,
    startFrame: 0, endFrame: 30, frameCount: 30, offsetStartFrame: 0, offsetEndFrame: 0,
  }]
  useWorkbenchStore.setState({ timeline })
  deleteCanvasSelection('shots', ['a'])
  expect(ids()).toEqual([])
  const feedback = vi.mocked(useToastStore.getState().push).mock.calls[0][0]
  expect(feedback.message).toMatch(/音频文件已保留|Audio files kept/)
  expect(/时间轴|timeline/.test(feedback.message)).toBe(linked)
  expect(useWorkbenchStore.getState().timeline.tracks[0].clips).toHaveLength(linked ? 0 : 1)
  feedback.onAction!()
  expect(state().nodes[0].result?.url).toBe(url)
})

it('keeps the active category, group visibility and locks in scope, including custom categories', () => {
  const categoryId = useWorkbenchStore.getState().addCategory('角色造型')!.id
  try {
    useWorkbenchStore.setState({ activeCategoryId: categoryId })
    state().restoreSnapshot({
      nodes: [node('other'), node('a', { categoryId }), node('b', { categoryId, position: { x: 50000, y: 0 } }),
        node('locked', { categoryId, locked: true }), node('hidden', { categoryId, groupId: 'g' })],
      groups: [group('g', ['hidden'], { categoryId, collapsed: true })], edges: [],
    })
    const original = snapshot()
    state().selectAllNodes()
    deleteCanvasSelection('shots')
    expect(state().canUndo).toBe(false)
    deleteCanvasSelection(categoryId)
    expect(ids()).toEqual(['other', 'locked', 'hidden'])
    const feedback = vi.mocked(useToastStore.getState().push).mock.calls[0][0]
    expect(feedback.message).toMatch(/2.*1/)
    expect(feedback.onAction).toBeTypeOf('function')
    feedback.onAction!()
    expect(snapshot()).toEqual(original)
    expect(state().canUndo).toBe(false)
  } finally {
    useWorkbenchStore.getState().setCategories([])
  }
})

it('removes only live menu targets once, including group connections and the pending wire', () => {
  state().restoreSnapshot({
    nodes: [node('a'), node('b', { groupId: 'g' }), node('c', { groupId: 'g' }), node('d'), node('e')],
    edges: [{ id: 'in', source: 'a', target: 'c', viaGroupId: 'g' }, { id: 'out', source: 'c', target: 'd', viaGroupId: 'g' }],
    groups: [group('g', ['b', 'c'], { inputLinks: [{ sourceNodeId: 'a' }, { sourceNodeId: 'e' }], outputLinks: [{ targetNodeId: 'd' }] })],
  })
  state().selectNode('e')
  state().startConnection('a')
  const original = snapshot()
  const events: CanvasShadowEvent[] = []
  setCanvasEventSinkForTests(batch => events.push(...batch))
  deleteCanvasSelection('shots', ['a', 'b', 'b', 'd', 'missing'])
  expect(ids()).toEqual(['c', 'e'])
  expect(state().selectedNodeIds).toEqual(['e'])
  expect(state().pendingConnectionSourceId).toBe('')
  expect(state().edges).toHaveLength(0)
  expect(state().groups[0]).toMatchObject({ nodeIds: ['c'], inputLinks: [{ sourceNodeId: 'e' }], outputLinks: [] })
  expect(events.filter(event => event.type === 'canvas.node.removed')).toHaveLength(3)
  expect(new Set(events.map(event => event.txnId)).size).toBe(1)
  const after = snapshot()
  expect(events.reduce(applyCanvasEvent, original)).toEqual(after)
  state().undo()
  expect(snapshot()).toEqual(original)
  expect(state().canUndo).toBe(false)
  state().redo()
  expect(snapshot()).toEqual(after)
})

it('does not suggest a deleted mirror after replay or redo of a batch', () => {
  const url = 'https://example.org/asset.png'
  const result = { id: 'asset', type: 'image' as const, url, createdAt: 1 }
  state().restoreSnapshot({
    nodes: [node('A', { result }), node('B', { result, meta: { classificationMirrorOf: 'A' } }),
      node('video', { kind: 'video', prompt: encodeMention(url) + ' A' })],
    groups: [], edges: [{ id: 'ref', source: 'A', target: 'video', viaPromptReference: true }],
  })
  const original = snapshot()
  const events: CanvasShadowEvent[] = []
  setCanvasEventSinkForTests(batch => events.push(...batch))
  state().selectNodes(['A', 'B'])
  deleteCanvasSelection('shots')
  const after = snapshot()
  expect(after.nodes[0].meta?.magicReferencePendingChoices).toEqual([{ name: 'A', mediaKind: 'image' }])
  expect(events.reduce(applyCanvasEvent, original)).toEqual(after)
  expect(events.reduce(applyCanvasEvent, after)).toEqual(after)
  state().undo()
  expect(snapshot()).toEqual(original)
  state().redo()
  expect(snapshot()).toEqual(after)
})

it('does not create undo history when only locked or stale targets remain', () => {
  state().restoreSnapshot({ nodes: [node('a', { locked: true })], edges: [], groups: [] })
  deleteCanvasSelection('shots', ['a', 'missing'])
  expect(state().deleteSelectedNodes(['missing'])).toBe(0)
  expect(state().canUndo).toBe(false)
  expect(ids()).toEqual(['a'])
})

it.each([false, true])('a stale toast cannot undo a later edit, even with reused IDs (switch=%s)', switchCanvas => {
  const seed = { nodes: [node('a'), node('b'), node('c')], edges: [], groups: [] }
  state().restoreSnapshot(seed)
  deleteCanvasSelection('shots', ['a', 'b'])
  const undo = vi.mocked(useToastStore.getState().push).mock.calls[0][0].onAction!
  if (switchCanvas) {
    state().restoreSnapshot(seed)
    deleteCanvasSelection('shots', ['a', 'b'])
  } else {
    state().deleteNode('c')
  }
  const after = snapshot()
  undo()
  expect(snapshot()).toEqual(after)
  expect(state().canUndo).toBe(true)
})
