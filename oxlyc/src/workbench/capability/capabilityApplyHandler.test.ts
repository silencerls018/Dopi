import { beforeEach, describe, expect, it, vi } from 'vitest'
import { handleCapabilityApply } from './capabilityApplyHandler'

const mocks = vi.hoisted(() => ({ ready: vi.fn(), activeId: vi.fn(), read: vi.fn(), apply: vi.fn(), canvasId: 'canvas' }))
vi.mock('../generationCanvas/store/generationCanvasStore', () => ({ useGenerationCanvasStore: { getState: () => ({ readDocumentSnapshot: mocks.read, applyExternalGraph: mocks.apply }) } }))
vi.mock('../project/workbenchProjectSession', () => ({ getActiveWorkbenchProjectId: mocks.activeId }))
vi.mock('../project/projectCanvasStore', () => ({ useProjectCanvasStore: { getState: () => ({ activeCanvasId: mocks.canvasId }) } }))
vi.mock('../creation/crewCanvasDeliveryReady', () => ({ isCrewCanvasDeliveryReady: mocks.ready }))
vi.mock('../../desktop/bridge', () => ({ getDesktopBridge: () => undefined }))
vi.mock('../../i18n', () => ({ default: { t: (key: string) => key } }))

const snapshot = { nodes: [], edges: [], groups: [], selectedNodeIds: [] }
beforeEach(() => { vi.clearAllMocks(); mocks.ready.mockReturnValue(true); mocks.activeId.mockReturnValue('project'); mocks.canvasId = 'canvas'; mocks.read.mockReturnValue(snapshot) })

describe('crew resume renderer readiness guard', () => {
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
})
