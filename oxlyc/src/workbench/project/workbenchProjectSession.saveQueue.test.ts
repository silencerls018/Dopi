import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createDefaultWorkbenchProjectPayload, type WorkbenchProjectRecordV1 } from './projectRecordSchema'

type MockCanvasState = { persistRevision: number; transientProgressRevision: number; nodes: unknown[] }
const mocks = vi.hoisted(() => ({ changed: null as null | (() => void), draftChanged: null as null | (() => void),
  stateChanged: null as null | ((state: MockCanvasState, previous: MockCanvasState) => unknown), getState: vi.fn(), projectId: 'test' }))
const interaction = vi.hoisted(() => ({ busy: false }))
vi.mock('../generationCanvas/components/canvasInteractionQuiet', () => ({ canvasInteractionBusy: () => interaction.busy }))
vi.mock('../generationCanvas/store/generationCanvasStore', () => ({ useGenerationCanvasStore: {
  getState: mocks.getState,
  subscribe: (selector: (state: MockCanvasState, previous: MockCanvasState) => unknown, listener?: () => void) => {
    const previous = { persistRevision: 1, transientProgressRevision: 0, nodes: [] }
    if (!listener) {
      mocks.stateChanged = selector
      mocks.draftChanged = () => selector({ ...previous, nodes: [] }, previous)
    } else if (selector(previous, previous) === 1) mocks.changed = listener
    return () => {}
  },
} }))
vi.mock('../workbenchStore', () => ({ useWorkbenchStore: { getState: mocks.getState, subscribe: () => () => {} } }))
vi.mock('../creation/directorPromptArchiveStore', () => ({ useDirectorPromptArchiveStore: {
  getState: () => ({ entries: [] }), subscribe: () => () => {},
} }))
vi.mock('./projectCanvasStore', () => ({ serializeProjectCanvases: () => ({}), hydrateProjectCanvases: vi.fn(),
  useProjectCanvasStore: { getState: () => ({ projectId: mocks.projectId }) },
}))
vi.mock('../../desktop/bridge', () => ({ getDesktopBridge: () => null }))
vi.mock('../generationCanvas/events/canvasEventEmitter', () => ({
  emitCanvasGesture: vi.fn(), getCanvasEventLastSeq: () => 0, seedCanvasEventLastSeq: vi.fn(),
}))
import { subscribeWorkbenchProjectPersistence, persistActiveWorkbenchProjectNow } from './workbenchProjectSession'
import { initializeProjectSaveStatus, useProjectSaveStatus } from './projectSaveStatus'

const saved = { id: 'test', savedAt: 1000 } as WorkbenchProjectRecordV1
let dispose: (() => void) | undefined
beforeEach(() => {
  interaction.busy = false
  mocks.projectId = 'test'
  initializeProjectSaveStatus('test', 500, true)
  vi.useFakeTimers()
  vi.stubGlobal('window', new EventTarget())
  const payload = createDefaultWorkbenchProjectPayload()
  mocks.getState.mockReturnValue({ ...payload, readDocumentSnapshot: () => payload.generationCanvas })
})
afterEach(() => { dispose?.(); dispose = undefined; vi.useRealTimers(); vi.unstubAllGlobals() })
function bind(saveProject = vi.fn().mockResolvedValue(saved), saveProjectSync = vi.fn().mockReturnValue(saved)) {
  const onSaveError = vi.fn()
  dispose = subscribeWorkbenchProjectPersistence({ projectId: 'test', projectName: 'Test',
    isHydrating: () => false, canPersist: () => true, saveProject, saveProjectSync, onSaved: vi.fn(), onSaveError })
  return { saveProject, saveProjectSync, onSaveError }
}
describe('save queue lifecycle', () => {
  it('does not show an unsaved document for runtime-only progress notifications', async () => {
    const api = bind()
    const previous = { persistRevision: 1, transientProgressRevision: 0, nodes: [] }
    mocks.stateChanged!({ ...previous, transientProgressRevision: 1, nodes: [] }, previous)
    await vi.advanceTimersByTimeAsync(1000)
    expect(useProjectSaveStatus.getState().phase).toBe('saved')
    expect(api.saveProject).not.toHaveBeenCalled()
    mocks.draftChanged!()
    expect(useProjectSaveStatus.getState().phase).toBe('pending')
  })
  it('never writes the incoming project stores to the outgoing project on cleanup', () => {
    const api = bind()
    mocks.changed!()
    mocks.projectId = 'next-project'
    dispose!(); dispose = undefined
    expect(api.saveProject).not.toHaveBeenCalled()
  })
  it('still saves pending edits on same-project teardown', () => {
    const api = bind()
    mocks.changed!()
    dispose!(); dispose = undefined
    expect(api.saveProject).toHaveBeenCalledWith('test', expect.any(Object), 'Test')
  })
  it('defers the previous drag save until the next drag finishes', async () => {
    const api = bind()
    mocks.changed!()
    interaction.busy = true
    await vi.advanceTimersByTimeAsync(1700)
    expect(api.saveProject).not.toHaveBeenCalled()
    interaction.busy = false
    await vi.advanceTimersByTimeAsync(200)
    expect(api.saveProject).toHaveBeenCalledOnce()
  })
  it('debounces rapid changes and does not use the unload fallback during editing', async () => {
    const api = bind()
    for (let n = 0; n < 10; n++) { mocks.changed!(); await vi.advanceTimersByTimeAsync(100) }
    expect(api.saveProject).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(700)
    expect(api.saveProject).toHaveBeenCalledTimes(1)
    expect(api.saveProjectSync).not.toHaveBeenCalled()
  })
  it('cancels stale pending autosaves and waits for the running save before explicit save', async () => {
    let finish!: (record: WorkbenchProjectRecordV1) => void
    const running = new Promise<WorkbenchProjectRecordV1>((resolve) => { finish = resolve })
    const save = vi.fn().mockReturnValueOnce(running).mockResolvedValue(saved)
    bind(save)
    mocks.changed!(); await vi.advanceTimersByTimeAsync(700)
    mocks.changed!(); await vi.advanceTimersByTimeAsync(700)
    const immediate = persistActiveWorkbenchProjectNow()
    expect(save).toHaveBeenCalledTimes(1)
    finish(saved); await immediate
    expect(save).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(1000)
    expect(save).toHaveBeenCalledTimes(2)
  })
  it('flushes once for beforeunload/pagehide and cancels the debounce timer', async () => {
    const api = bind()
    mocks.changed!()
    window.dispatchEvent(new Event('beforeunload', { cancelable: true }))
    window.dispatchEvent(new Event('pagehide'))
    await vi.advanceTimersByTimeAsync(1000)
    expect(api.saveProjectSync).toHaveBeenCalledTimes(1)
    expect(api.saveProject).not.toHaveBeenCalled()
  })
  it('prevents unload and reports a failed final save', () => {
    const api = bind(undefined, vi.fn(() => { throw new Error('disk full') }))
    const event = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    expect(api.onSaveError).toHaveBeenCalled()
    expect(useProjectSaveStatus.getState().phase).toBe('error')
  })
  it('shows draft changes without advancing the blur/commit autosave cadence', async () => {
    const api = bind()
    mocks.draftChanged!()
    expect(useProjectSaveStatus.getState().phase).toBe('pending')
    await vi.advanceTimersByTimeAsync(1000)
    expect(api.saveProject).not.toHaveBeenCalled()
    mocks.changed!()
    await vi.advanceTimersByTimeAsync(700)
    expect(useProjectSaveStatus.getState()).toMatchObject({ phase: 'saved', lastSavedAt: 1000 })
  })
  it('does not mark newer edits saved when an older queued snapshot completes', async () => {
    const completions: Array<(record: WorkbenchProjectRecordV1) => void> = []
    bind(vi.fn(() => new Promise<WorkbenchProjectRecordV1>(resolve => { completions.push(resolve) })))
    mocks.changed!()
    expect(useProjectSaveStatus.getState().phase).toBe('pending')
    await vi.advanceTimersByTimeAsync(700)
    expect(useProjectSaveStatus.getState().phase).toBe('saving')
    mocks.changed!(); await vi.advanceTimersByTimeAsync(700)
    mocks.changed!() // A third edit is newer than BOTH snapshots in the queue.
    completions[0](saved); await vi.advanceTimersByTimeAsync(0)
    completions[1]({ ...saved, savedAt: 2000 }); await vi.advanceTimersByTimeAsync(0)
    expect(useProjectSaveStatus.getState()).toMatchObject({ phase: 'pending', lastSavedAt: 2000 })
    await vi.advanceTimersByTimeAsync(700)
    completions[2]({ ...saved, savedAt: 3000 }); await vi.advanceTimersByTimeAsync(0)
    expect(useProjectSaveStatus.getState()).toMatchObject({ phase: 'saved', lastSavedAt: 3000 })
  })
  it('keeps failure and last success visible until an explicit retry succeeds', async () => {
    const api = bind(vi.fn().mockRejectedValueOnce(new Error('disk full')).mockResolvedValue(saved))
    mocks.changed!(); await vi.advanceTimersByTimeAsync(700)
    expect(useProjectSaveStatus.getState()).toMatchObject({ phase: 'error', lastSavedAt: 500, error: 'disk full' })
    mocks.changed!()
    expect(useProjectSaveStatus.getState().phase).toBe('error')
    await persistActiveWorkbenchProjectNow()
    expect(useProjectSaveStatus.getState()).toMatchObject({ phase: 'saved', lastSavedAt: 1000, error: null })
    await vi.advanceTimersByTimeAsync(1000)
    expect(api.saveProject).toHaveBeenCalledTimes(2)
  })
  it('ignores an old project receipt after a different project opens', async () => {
    let complete!: (record: WorkbenchProjectRecordV1) => void
    bind(vi.fn(() => new Promise<WorkbenchProjectRecordV1>(resolve => { complete = resolve })))
    mocks.changed!(); await vi.advanceTimersByTimeAsync(700)
    initializeProjectSaveStatus('other', 4000, true)
    mocks.projectId = 'other'
    dispose!(); dispose = undefined
    complete(saved); await vi.advanceTimersByTimeAsync(0)
    expect(useProjectSaveStatus.getState()).toMatchObject({ projectId: 'other', phase: 'saved', lastSavedAt: 4000 })
  })
})
