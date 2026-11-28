import { afterEach, describe, expect, it, vi } from 'vitest'
import { useCanvasPerformanceStore } from '../../media/canvasPerformanceStore'
import { createDefaultWorkbenchProjectPayload } from './projectRecordSchema'
import { restoreWorkbenchProjectPayload } from './workbenchProjectSession'
import { releaseWorkbenchProjectRuntimeState } from './releaseWorkbenchProjectSession'

vi.mock('../../desktop/bridge', () => ({ getDesktopBridge: () => null }))
afterEach(() => {
  releaseWorkbenchProjectRuntimeState()
  useCanvasPerformanceStore.setState({ enabled: false })
})

describe('project preview ownership', () => {
  it('releases old previews on direct A-to-B opening while preserving performance mode', () => {
    const payload = createDefaultWorkbenchProjectPayload()
    restoreWorkbenchProjectPayload(payload, 'A')
    useCanvasPerformanceStore.setState({ enabled: true, entries: { old: { status: 'pending' } }, total: 1 })
    restoreWorkbenchProjectPayload(payload, 'B')
    expect(useCanvasPerformanceStore.getState()).toMatchObject({ enabled: true, entries: {}, total: 0 })
  })
  it('keeps reusable previews on a same-project restore', () => {
    const payload = createDefaultWorkbenchProjectPayload()
    restoreWorkbenchProjectPayload(payload, 'A')
    useCanvasPerformanceStore.setState({ enabled: true, entries: { cached: { status: 'ready' } }, total: 1 })
    restoreWorkbenchProjectPayload(payload, 'A')
    expect(useCanvasPerformanceStore.getState().entries.cached?.status).toBe('ready')
  })
})
