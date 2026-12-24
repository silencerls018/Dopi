import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setDesktopActiveProjectId } from '../../../desktop/activeProject'
import { useProjectCanvasStore } from '../../project/projectCanvasStore'
import { setActiveWorkbenchProjectSaveTarget } from '../../project/workbenchProjectSession'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { useGenerationQueueStore as queue } from '../runner/generationQueueStore'
import { useGenerationCanvasStore as store } from '../store/generationCanvasStore'
import { requestedCanvasLayout } from './canvasLayoutTask'
import { canvasTaskPlan } from './canvasTaskPlan'
import type { TaskInput } from './canvasTaskHistory'

it.each(['整理画布', '请帮我整理一下画布。', '帮我把画布整理一下！', '按制作流程整理整张画布', '重新排版当前画布',
  '整理画布，按流程排列'])('recognizes only a complete whole-board command %s', text => {
  expect(requestedCanvasLayout(text)).toBe('flow')
})

it.each(['按类别整理画布', '请按素材类型整理画布', '把当前画布按类别分区排列', '整理画布，按类别分区排列',
  '将画布按照分类整理一下'])('resolves explicit category layout %s', text => {
  expect(requestedCanvasLayout(text)).toBe('type')
})

it.each(['整理', '整理画布？', '帮我整理画布可以吗', '请问如何整理画布', '不要整理画布', '我说的“整理画布”是什么意思',
  '整理画布选中部分', '把画布里选中的节点整理一下', '整理画布，保留左边的两个', '按类别整理画布，按流程排列',
  '把画布按时间排序', '整理画布，新建场景', '整理画布并生成一张图', '整理另一个画布', '把画布', '按类别整理画布？',
  '整理画布\n不要执行', '整理画布，按类别分区排列后删除空节点'])('leaves ambiguous and composite requests to the assistant %s', text => {
  expect(requestedCanvasLayout(text)).toBeUndefined()
})

const owner = { projectId: 'fixture', canvasId: 'active' }
const node = (id: string, overrides?: Partial<GenerationCanvasNode>): GenerationCanvasNode => ({
  id, kind: 'image', title: id, categoryId: 'shots', position: { x: 0, y: 0 }, prompt: '勿改原文', ...overrides,
})
const request = (patch: Partial<TaskInput> = {}): TaskInput => ({
  ...owner, history: [], nodes: store.getState().nodes, selected: ['locked'], text: '整理画布', allowLocalLayout: true, ...patch,
})
const handlers = () => ({ report: vi.fn(), remember: vi.fn(), cancelled: () => false })

describe('assistant whole-canvas layout', () => {
  beforeEach(() => {
    setDesktopActiveProjectId(owner.projectId)
    setActiveWorkbenchProjectSaveTarget({ projectId: owner.projectId, projectName: '测试', canPersist: () => true,
      saveProject: vi.fn(), onSaved: vi.fn() })
    useProjectCanvasStore.setState({ projectId: owner.projectId, activeCanvasId: owner.canvasId })
    store.getState().restoreSnapshot({
      nodes: [node('locked', { locked: true }), node('queued', { groupId: 'g' }), node('sibling', { groupId: 'g' }),
        node('pic'), node('movie', { kind: 'video' }), node('empty', { categoryId: 'cast', prompt: '' })],
      edges: [{ id: 'edge', source: 'pic', target: 'movie' }],
      groups: [{ id: 'g', name: '排队中', categoryId: 'shots', nodeIds: ['queued', 'sibling'], createdAt: 1, updatedAt: 2 }],
    })
    store.getState().selectNode('locked')
    queue.getState().enqueueBatch([['queued']], owner)
  })
  afterEach(() => {
    queue.setState({ entries: [], batches: {} })
    useProjectCanvasStore.setState(useProjectCanvasStore.getInitialState())
    setActiveWorkbenchProjectSaveTarget(null)
    setDesktopActiveProjectId(null)
  })

  it.each([['整理画布', '按制作流程整理画布'], ['按类别整理画布', '按类型整理画布']])(
    'moves across categories exactly once while protecting locks, pending groups and contents for %s', async (text, label) => {
      const before = store.getState().readSnapshot()
      const revision = store.getState().persistRevision
      const hook = handlers()
      const result = await canvasTaskPlan(request({ text })).local!(hook)
      expect(result).toContain('已移动 3 个节点')
      expect(result).toContain('1 个已锁定')
      expect(result).toContain('1 个有未完成任务')
      expect(result).toContain('1 个随组保留')
      expect(hook.report).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        label, message: result, status: 'done', toolName: 'oxlyc_organize_canvas', targetCanvasId: owner.canvasId,
      }))
      const after = store.getState().readSnapshot()
      expect(after.nodes.slice(0, 3)).toEqual(before.nodes.slice(0, 3))
      expect(after).toEqual({ ...before, nodes: before.nodes.map((n, i) => ({ ...n, position: after.nodes[i].position })) })
      expect(store.getState().persistRevision).toBe(revision + 1)
      expect(await canvasTaskPlan(request({ text })).local!(handlers())).toContain('未移动节点')
      expect(store.getState().persistRevision).toBe(revision + 1)
      store.getState().undo()
      expect(store.getState().nodes).toEqual(before.nodes)
      expect(store.getState().canUndo).toBe(false)
      store.getState().redo()
      expect(store.getState().nodes).toEqual(after.nodes)
    })

  it('keeps product-specific library actions, attached requests and off-screen queues out of the fast path', () => {
    expect(canvasTaskPlan(request(), { layoutOnly: true }).local).toBeTypeOf('function')
    expect(canvasTaskPlan(request({ text: '放到全剧资产库' }), { layoutOnly: true })).toEqual({})
    expect(canvasTaskPlan(request({ fresh: true })).local).toBeTypeOf('function')
    for (const patch of [{ allowLocalLayout: false }, { attachedId: 'pic' }, { fresh: true, allowLocalLayout: undefined },
      { choice: { messageId: 'mid', questionId: 'qid', optionId: 'opt' } }])
      expect(canvasTaskPlan(request(patch)).local).toBeUndefined()
  })

  it.each(['project', 'canvas', 'save', 'desktop', 'cancel'])('refuses to write or report success after %s changes', async change => {
    const task = canvasTaskPlan(request()).local!
    const before = store.getState().readSnapshot()
    const hook = handlers()
    if (change === 'project') useProjectCanvasStore.setState({ projectId: 'other' })
    if (change === 'canvas') useProjectCanvasStore.setState({ activeCanvasId: 'other' })
    if (change === 'desktop') setDesktopActiveProjectId('other')
    if (change === 'save') setActiveWorkbenchProjectSaveTarget(null)
    if (change === 'cancel') await task({ ...hook, cancelled: () => true })
    else await expect(task(hook)).rejects.toThrow('未移动节点')
    expect(hook.report).not.toHaveBeenCalled()
    expect(store.getState().readSnapshot()).toEqual(before)
  })

  it('verifies committed positions before claiming success if the change has already been undone', async () => {
    const hook = handlers()
    const stop = store.subscribe(state => {
      if (!state.canUndo) return
      stop()
      state.undo()
    })
    try { await expect(canvasTaskPlan(request()).local!(hook)).rejects.toThrow('未能确认整理结果') }
    finally { stop() }
    expect(hook.report).not.toHaveBeenCalled()
  })
})
