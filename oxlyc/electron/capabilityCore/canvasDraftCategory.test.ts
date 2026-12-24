import { beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import { assertCanvasAssistantAction, beginCanvasAssistantTurn, resolveCanvasRequest, scopedCanvasParams,
  acceptCanvasIntentSteer } from './canvasAssistantScope'
import { emptyCanvasSnapshot, type CanvasSnapshot } from './canvasGraph'
import { type CanvasChatActivity } from '../shared/canvasChat'
import { dispatch } from './dispatcher'
import { createRendererGateway } from './gateway'
import { requestRenderer } from './rendererBridge'
import { handleCapabilityApply } from '../../src/workbench/capability/capabilityApplyHandler'

// The dispatcher, IPC contract, graph placement and renderer compare-and-swap
// are real. Only the window, backing stores and external services are faked.
const live = vi.hoisted(() => ({
  graph: {} as CanvasSnapshot, activeCanvas: 'one', activeCategory: 'shots', hidden: false,
}))
vi.mock('../projects/repository', () => ({ readProject: () => null, projectDirById: () => '', listProjects: () => [] }))
vi.mock('./rendererBridge', () => ({ requestRenderer: vi.fn() }))
vi.mock('./crewDelivery', () => ({ crewDelivery: vi.fn() }))
vi.mock('./crewHandoff', () => ({ readCrewInput: vi.fn() }))
vi.mock('./crewWork', () => ({ crewWork: vi.fn() }))
vi.mock('../../src/workbench/project/workbenchProjectSession', () => ({
  getActiveWorkbenchProjectId: () => 'project', isWorkbenchProjectPersistenceReady: () => true,
}))
vi.mock('../../src/workbench/project/projectCanvasStore', () => ({ useProjectCanvasStore: { getState: () => ({
  activeCanvasId: live.activeCanvas, projectId: 'project', canvases: [{ id: live.activeCanvas }],
}) } }))
vi.mock('../../src/workbench/workbenchStore', () => ({ useWorkbenchStore: { getState: () => ({
  activeCategoryId: live.activeCategory,
  setActiveCategoryId: (id: string) => { live.activeCategory = id },
  categories: [{ id: 'shots' }, { id: 'prop', isHidden: live.hidden }, { id: 'custom' }],
}) } }))
vi.mock('../../src/workbench/generationCanvas/store/generationCanvasStore', () => ({ useGenerationCanvasStore: { getState: () => ({
  readDocumentSnapshot: () => structuredClone(live.graph), applyExternalGraph: (snapshot: CanvasSnapshot) => { live.graph = snapshot },
}) } }))
vi.mock('../../src/workbench/generationCanvas/events/canvasEventEmitter', () => ({ flushProjectCanvasEvents: vi.fn() }))
vi.mock('../../src/workbench/project/assistantSceneCanvas', () => ({ applyAssistantSceneRequest: vi.fn() }))
vi.mock('../../src/desktop/bridge', () => ({ getDesktopBridge: () => undefined }))
vi.mock('../../src/i18n', () => ({ default: { t: (key: string) => key } }))

beforeEach(() => {
  live.graph = emptyCanvasSnapshot()
  live.activeCategory = 'shots'
  live.activeCanvas = 'one'
  live.hidden = false
  vi.mocked(requestRenderer).mockReset().mockImplementation((op, params) =>
    handleCapabilityApply(op, structuredClone(params) as Record<string, unknown>))
})

const scope = { projectId: 'project', canvasId: 'one', threadId: 'story' }
const message = '在道具分类创建两张图片草稿'
const plan = { userQuote: message, target: '道具', effects: ['create'], nodeIds: ['source'] }
const draft = { kind: 'image', title: '信封', x: 30, y: 60 }

function turn(agent = 'workbuddy', text = message) {
  const activities: CanvasChatActivity[] = []
  const end = beginCanvasAssistantTurn({ ...scope, agent, message: text }, activity => activities.push(activity))
  onTestFinished(end)
  const context = { makeGateway: createRendererGateway, runTask: vi.fn() }
  const params = (method: string, args: object = {}) => scopedCanvasParams(scope, method, { ...args, canvasIntentCheck: true })
  const call = (method: string, args: object) => dispatch(method, params(method, args), context)
  const change = (categoryId = 'prop') => call('canvas.control', { action: 'switch_category', categoryId })
  const add = (nodes: object[] = [draft]) => call('canvas.addNodes', { nodes })
  const review = (args: { userQuote: string; target: string; effects: string[]; nodeIds?: string[] } = plan) =>
    resolveCanvasRequest(params('canvas.resolveRequest', args))
  return { activities, params, change, add, review, end, call }
}

it.each(['hermes', 'workbuddy'])('keeps %s drafts in the confirmed category despite UI changes and releases it on turn end', async agent => {
  const f = turn(agent)
  f.review()
  await expect(f.change()).resolves.toMatchObject({ activeCategoryId: 'prop', canvasId: 'one' })
  live.activeCategory = 'shots'
  await f.add([draft, { ...draft, kind: 'video', categoryId: 'prop' }])
  expect(live.graph.nodes.map(node => node.categoryId)).toEqual(['prop', 'prop'])
  expect(live.graph.nodes.every(node => !node.shotIndex)).toBe(true)
  expect(live.graph).not.toHaveProperty('capabilityVisibleCategoryIds')
  expect(live.activeCategory).toBe('shots')
  await expect(f.add([{ ...draft, categoryId: 'custom' }])).rejects.toThrow('已切换')
  await expect(f.call('canvas.control', { action: 'select', nodeIds: ['foreign'] })).rejects.toThrow('节点范围')
  expect(f.activities.some(a => a.kind === 'question')).toBe(false)
  f.end()
  const next = turn(agent)
  next.review()
  await next.add()
  expect(live.graph.nodes.at(-1)?.categoryId).toBe('shots')
})

it('supports explicit visible categories and rejects hidden, deleted and invalid IDs atomically', async () => {
  const f = turn()
  f.review()
  live.hidden = true
  for (const categoryId of ['prop', 'missing', '', null]) {
    await expect(f.add([draft, { ...draft, categoryId }])).rejects.toThrow('可见分类')
    expect(live.graph.nodes).toEqual([])
  }
  await f.add([{ ...draft, categoryId: 'custom' }, draft])
  expect(live.graph.nodes.map(n => n.categoryId)).toEqual(['custom', 'shots'])
})

it('never falls back when a category disappears before commit or a switch fails', async () => {
  const f = turn()
  f.review()
  await f.change()
  vi.mocked(requestRenderer).mockImplementation(async (op, params) => {
    if (op === 'canvas.apply') live.hidden = true
    return handleCapabilityApply(op, structuredClone(params) as Record<string, unknown>)
  })
  await expect(f.add()).rejects.toThrow('隐藏')
  await expect(f.add()).rejects.toThrow('隐藏')
  await expect(f.change('deleted')).rejects.toThrow('可见分类')
  await expect(f.add()).rejects.toThrow('分类切换')
  expect(live.graph.nodes).toEqual([])
})

it('rejects a mismatched switch receipt, concurrent drafts and calls into a closed canvas', async () => {
  const f = turn()
  f.review()
  vi.mocked(requestRenderer).mockResolvedValueOnce({ ok: true, canvasId: 'other', activeCategoryId: 'prop' })
  await expect(f.change()).rejects.toThrow('未确认')
  const switching = f.change()
  await expect(f.add()).rejects.toThrow('分类切换')
  await switching
  live.activeCanvas = 'two'
  await expect(f.add()).rejects.toThrow('原来的画布')
  await expect(f.change()).rejects.toThrow('原场次')
  expect(live.graph.nodes).toEqual([])
})

it('revokes the captured destination on steer before a read completes', async () => {
  const f = turn()
  f.review()
  await f.change()
  const creating = f.add()
  acceptCanvasIntentSteer(scope)('先别创建，改成添加角色')
  await expect(creating).rejects.toThrow('任务已更新')
  expect(live.graph.nodes).toEqual([])
})

it.each(['可以啊，放到资产库里去吧，就这个了', '我再重新说一遍，你仔细听好了。现在把生成这个图片放入到资产库里面去',
  '关于“把选中的这张成图加入全剧资产库？”：加入全剧资产库：把当前选中的这张邀请函成图作为「烫金慈善晚宴邀请函」道具资产入库',
  '我的意思是把它放到资产库里，然后作为定稿'])('refuses unrelated effects even when the agent cites the exact user quote %s', text => {
  const f = turn('hermes', text)
  expect(() => f.review({ ...plan, userQuote: text, effects: ['layout', 'create', 'edit', 'generate', 'delete'] })).toThrow('全剧资产库')
  for (const [method, args] of [
    ['canvas.addNodes', { nodes: [draft] }], ['canvas.addAssetGroups', { groups: [{}] }],
    ['canvas.control', { action: 'switch_category' }], ['canvas.edit', { operations: [{ type: 'layout' }] }],
    ['canvas.deleteNodes', { nodeIds: ['source'] }], ['generate', { nodeId: 'source' }],
    ['drama.analysis', { action: 'publish' }],
  ] as const) {
    expect(() => assertCanvasAssistantAction(f.params(method, args), method)).toThrow('全剧资产库')
  }
  expect(() => assertCanvasAssistantAction(f.params('canvas.read'), 'canvas.read')).not.toThrow()
  expect(f.activities).toEqual([])
  expect(requestRenderer).not.toHaveBeenCalled()
})

it('does not steal an existing analysis publication from its own revision check', () => {
  const text = '加入全剧资产库'
  const f = turn('hermes', text)
  f.review({ userQuote: text, target: '已核实的拆解清单', effects: ['edit'] })
  expect(() => assertCanvasAssistantAction(f.params('drama.analysis', { action: 'publish' }), 'drama.analysis')).toThrow('status')
})

it.each([
  ['颜色不要变啊，文字都是英文，我靠', 'image', true],
  ['背景太深了', 'image', true],
  ['颜色不要变，重新生成一张', 'image', false],
  ['保持原配色，重绘一张', 'image', false],
  ['画一张，背景换成树林', 'image', false],
  ['背景改成粉色，视频再做一次', 'video', false],
  ['背景太深了', 'text', false],
] as const)('checks independent image spend intent for %s', (text, intent, blocked) => {
  const f = turn('workbuddy', text)
  f.review({ userQuote: text, target: '图片', effects: ['generate'] })
  const check = () => assertCanvasAssistantAction(f.params('generate', { intent }), 'generate')
  if (blocked) expect(check).toThrow('尚未授权再次出图')
  else expect(check).not.toThrow()
})
