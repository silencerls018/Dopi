import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { confirmDialog } from '../../design/confirmDialogStore'
import i18n from '../../i18n'
import { handleCapabilityApply } from './capabilityApplyHandler'

const mocks = vi.hoisted(() => ({ ready: vi.fn(), activeId: vi.fn(), read: vi.fn(), apply: vi.fn(), layout: vi.fn(), canvasId: 'canvas' }))
const scene = vi.hoisted(() => ({ place: vi.fn(), inspect: vi.fn(), list: vi.fn(), ensureFolder: vi.fn() }))
vi.mock('../generationCanvas/store/generationCanvasStore', () => ({ useGenerationCanvasStore: { getState: () => ({ readDocumentSnapshot: mocks.read, applyExternalGraph: mocks.apply, applyLayoutPositions: mocks.layout }) } }))
vi.mock('../project/workbenchProjectSession', () => ({ getActiveWorkbenchProjectId: mocks.activeId,
  isWorkbenchProjectPersistenceReady: mocks.ready, persistActiveWorkbenchProjectNow: async () => true }))
vi.mock('../project/assistantSceneCanvas', () => ({ applyAssistantSceneRequest: scene.place }))
vi.mock('../generationCanvas/events/canvasEventEmitter', () => ({ flushProjectCanvasEvents: async () => {} }))
vi.mock('../project/projectCanvasStore', () => ({ useProjectCanvasStore: { getState: () => ({ activeCanvasId: mocks.canvasId }) } }))
vi.mock('../creation/crewCanvasDeliveryReady', () => ({ isCrewCanvasDeliveryReady: mocks.ready }))
vi.mock('../../desktop/bridge', () => ({ getDesktopBridge: () => ({ sceneBlocking: { inspect: scene.inspect, list: scene.list }, workspace: { ensureSceneFolder: scene.ensureFolder } }) }))
vi.mock('../../design/confirmDialogStore', () => ({ confirmDialog: vi.fn() }))

const snapshot = { nodes: [], edges: [], groups: [], selectedNodeIds: [] }
beforeEach(() => { vi.clearAllMocks(); mocks.ready.mockReturnValue(true); mocks.activeId.mockReturnValue('project'); mocks.canvasId = 'canvas'; mocks.read.mockReturnValue(snapshot) })

afterEach(async () => { await i18n.changeLanguage('zh-CN') })

it('localizes the spend confirmation while keeping model and prompt text and rechecking the active canvas', async () => {
  const request = { projectId: 'project', expectedCanvasId: 'canvas', modelKey: '模型 $&', prompt: '原文 {{model}} $t(common.cancel)' }
  vi.mocked(confirmDialog).mockResolvedValueOnce(false)
  expect(await handleCapabilityApply('canvas.assistant-confirm-generate', request)).toEqual({ confirmed: false })
  expect(confirmDialog).toHaveBeenCalledWith(expect.objectContaining({
    title: '确认生成', confirmLabel: '确认生成', cancelLabel: '取消',
    message: '画布助手将使用 模型 $& 生成内容，会消耗模型额度。\n\n' + request.prompt,
  }))
  await i18n.changeLanguage('en')
  vi.mocked(confirmDialog).mockImplementationOnce(async () => { mocks.canvasId = 'changed'; return true })
  expect(await handleCapabilityApply('canvas.assistant-confirm-generate', request)).toEqual({ confirmed: false })
  expect(confirmDialog).toHaveBeenLastCalledWith(expect.objectContaining({
    title: 'Confirm generation', confirmLabel: 'Confirm generation', cancelLabel: 'Cancel',
    message: 'The canvas assistant will use 模型 $& to generate content. This will spend model credits.\n\n' + request.prompt,
  }))
  await handleCapabilityApply('canvas.assistant-confirm-generate', request)
  expect(confirmDialog).toHaveBeenCalledTimes(2)
})

describe('crew resume renderer readiness guard', () => {
  it('measures only newly created drafts on live apply and keeps the saved snapshot free of layout hints', async () => {
    const card = { id: 'existing', kind: 'image', position: { x: 160, y: 160 }, size: { width: 340, height: 280 },
      categoryId: 'shots', title: 'image', meta: { aspect_ratio: '16:9' } }
    const current = { ...snapshot, nodes: [{ ...card, locked: true }] }
    mocks.read.mockReturnValue(current)
    const proposal = { ...current, nodes: [...current.nodes, { ...card, id: 'a' }, { ...card, id: 'b' }] }
    await handleCapabilityApply('canvas.apply', { projectId: 'project', snapshot: proposal,
      expected: { ...current, capabilityCanvasId: 'canvas' }, autoPlaceIds: ['existing', 'a', 'b'] })
    const [applied] = mocks.apply.mock.calls[0]
    expect(applied.nodes[0]).toEqual(current.nodes[0])
    expect(applied.nodes[1].position.x).toBeGreaterThanOrEqual(160 + 520 + 64)
    expect(applied.nodes[2].position.x).toBeGreaterThanOrEqual(applied.nodes[1].position.x + 520 + 64)
    expect(applied.nodes[2].position.y).toBe(applied.nodes[1].position.y)
    expect(proposal.nodes[1].position).toEqual(card.position)
    expect(applied).not.toHaveProperty('autoPlaceIds')
    expect(applied).not.toHaveProperty('capabilityLayout')
  })
  it('rechecks transient layout metrics after IPC cloning and rejects a stale queue', async () => {
    const input = { projectId: 'project', forLayout: true }
    const expected = structuredClone(await handleCapabilityApply('canvas.read-doc', input))
    expect(expected).toMatchObject({ capabilityLayout: { sizes: {}, busyNodeIds: [] } })
    await handleCapabilityApply('canvas.apply', { projectId: 'project', snapshot, expected })
    const stale = { ...expected as object, capabilityLayout: { sizes: {}, busyNodeIds: ['queued'] } }
    await expect(handleCapabilityApply('canvas.apply', { projectId: 'project', snapshot, expected: stale })).rejects.toThrow('排版期间')
    expect(mocks.layout).toHaveBeenCalledTimes(1)
    expect(mocks.apply).not.toHaveBeenCalled()
  })

  it.each(['canvas.read-doc', 'canvas.apply', 'canvas.control'])('rejects foreground %s while the store still belongs to the prior project', async op => {
    mocks.activeId.mockReturnValue('new-project')
    await expect(handleCapabilityApply(op, { projectId: 'new-project', requireActiveProject: true, snapshot })).rejects.toThrow('目标项目画布加载')
    expect(mocks.apply).not.toHaveBeenCalled()
    expect(mocks.read).not.toHaveBeenCalled()
  })
  it.each([true, false])('places a video draft and ensures its folder without querying a blocking board (created=%s)', async created => {
    const request = { action: 'place', scene: '1-7', drafts: [{ kind: 'video', key: 'shot-1', title: '镜头一', prompt: '中景。' }] }
    scene.place.mockReturnValue({ scene: '1-07', created, placed: ['shot-id'] })
    await handleCapabilityApply('canvas.scene', { projectId: 'project', expectedCanvasId: 'canvas', request })
    expect(scene.place).toHaveBeenCalledWith('project', 'canvas', request, [], undefined, undefined)
    expect(scene.ensureFolder).toHaveBeenCalledWith({ projectId: 'project', name: '1-07' })
    expect(scene.inspect).not.toHaveBeenCalled()
    expect(scene.list).not.toHaveBeenCalled()
  })
  it.each(['canvas.read-doc', 'canvas.apply'])('refuses %s during hydration even if main already knows the active project', async op => {
    mocks.ready.mockReturnValue(false)
    await expect(handleCapabilityApply(op, { projectId: 'project', requireReady: true, snapshot })).rejects.toThrow('CREW_CANVAS_NOT_READY')
    expect(mocks.read).not.toHaveBeenCalled(); expect(mocks.apply).not.toHaveBeenCalled()
  })

  it('requires an active canvas, then reports the exact project and canvas to the recovery preflight', async () => {
    mocks.canvasId = ''
    await expect(handleCapabilityApply('canvas.read-doc', { projectId: 'project', requireReady: true })).rejects.toThrow('CREW_CANVAS_NOT_READY')
    mocks.canvasId = 'canvas'
    await expect(handleCapabilityApply('canvas.read-doc', { projectId: 'project', requireReady: true })).resolves.toMatchObject({ capabilityProjectId: 'project', capabilityCanvasId: 'canvas' })
    expect(mocks.ready).toHaveBeenCalledWith('project')
  })

  it('rechecks readiness when applying, while keeping the existing compare-and-swap protection', async () => {
    const expected = await handleCapabilityApply('canvas.read-doc', { projectId: 'project', requireReady: true })
    mocks.ready.mockReturnValue(false)
    await expect(handleCapabilityApply('canvas.apply', { projectId: 'project', requireReady: true, snapshot, expected })).rejects.toThrow('CREW_CANVAS_NOT_READY')
    mocks.ready.mockReturnValue(true); mocks.canvasId = 'other-canvas'
    await expect(handleCapabilityApply('canvas.apply', { projectId: 'project', requireReady: true, snapshot, expected })).rejects.toThrow('画布已变化')
    expect(mocks.apply).not.toHaveBeenCalled()
  })

  it('preserves legacy reads and applies without the recovery-only readiness option', async () => {
    mocks.ready.mockReturnValue(false)
    await expect(handleCapabilityApply('canvas.read-doc', { projectId: 'project' })).resolves.toEqual({ ...snapshot, capabilityCanvasId: 'canvas' })
    await handleCapabilityApply('canvas.apply', { projectId: 'project', snapshot })
    expect(mocks.apply).toHaveBeenCalledWith(snapshot)
    expect(mocks.ready).not.toHaveBeenCalled()
  })

  it('accepts equivalent IPC clones and older snapshots with omitted optional fields', async () => {
    const current = { ...snapshot, nodes: [{ id: 'a', history: [{ id: 'result' }], error: undefined }] }
    mocks.read.mockReturnValue(current)
    const expected = { ...structuredClone(current), capabilityCanvasId: 'canvas' }
    for (const prior of [expected, JSON.parse(JSON.stringify(expected))]) {
      await handleCapabilityApply('canvas.apply', { projectId: 'project', snapshot, expected: prior })
    }
    expect(mocks.apply).toHaveBeenCalledTimes(2)
  })

  it.each([
    { nodes: [{ id: 'a', history: [{ id: 'new-result' }] }] },
    { nodes: [{ id: 'a', history: [{ id: 'result' }], prompt: '手动修改' }] },
    { edges: [{ id: 'edge', source: 'a', target: 'b' }] },
    { groups: [{ id: 'group', nodeIds: ['a'] }] },
    { selectedNodeIds: ['a'] },
  ])('rejects a concurrent edit before replacing the graph (%j)', async change => {
    const original = { ...snapshot, nodes: [{ id: 'a', history: [{ id: 'result' }] }] }
    const expected = { ...structuredClone(original), capabilityCanvasId: 'canvas' }
    mocks.read.mockReturnValue({ ...original, ...change })
    await expect(handleCapabilityApply('canvas.apply', { projectId: 'project', snapshot, expected })).rejects.toThrow('画布已变化')
    expect(mocks.apply).not.toHaveBeenCalled()
  })
})
