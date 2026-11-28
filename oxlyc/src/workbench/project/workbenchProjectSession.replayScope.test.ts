import { afterEach, describe, expect, it, vi } from 'vitest'
vi.mock('../../desktop/bridge', () => ({ getDesktopBridge: vi.fn() }))
import { getDesktopBridge } from '../../desktop/bridge'
import { createDefaultWorkbenchProjectPayload } from './projectRecordSchema'
import { hydrateProjectCanvases, releaseProjectCanvases, useProjectCanvasStore } from './projectCanvasStore'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { replayCanvasEventTailAndSealGenesis } from './workbenchProjectSession'
import { getCanvasEventLastSeq, setCanvasEventProjectIdProvider, setCanvasEventSinkForTests } from '../generationCanvas/events/canvasEventEmitter'

const snapshot = (id?: string) => ({ nodes: id ? [{ id, kind: 'text' as const, title: id, prompt: '', position: { x: 0, y: 0 } }] : [], edges: [], groups: [], selectedNodeIds: [] })
function open(projectId: string, twoScenes = false) {
  const payload = { ...createDefaultWorkbenchProjectPayload(), generationCanvas: snapshot(`${projectId}-node`), generationCanvasLastSeq: 10,
    activeGenerationCanvasId: 'scene-1', generationCanvases: [
      { id: 'scene-1', name: '1-1', createdAt: 1, updatedAt: 1, snapshot: snapshot(`${projectId}-node`) },
      ...(twoScenes ? [{ id: 'scene-2', name: '1-2', createdAt: 1, updatedAt: 1, snapshot: snapshot('other-node') }] : []),
    ] }
  useGenerationCanvasStore.getState().restoreSnapshot(hydrateProjectCanvases(projectId, payload))
  return payload
}
afterEach(async () => {
  await vi.runAllTimersAsync()
  vi.useRealTimers()
  vi.mocked(getDesktopBridge).mockReturnValue(null)
  setCanvasEventSinkForTests(null)
  setCanvasEventProjectIdProvider(() => null)
  releaseProjectCanvases()
})
describe('project/scene scoped restart replay', () => {
  it('keeps another scene empty restore out of the active scene while recovering its own tail', async () => {
    vi.useFakeTimers()
    setCanvasEventProjectIdProvider(() => useProjectCanvasStore.getState().projectId)
    const payload = open('project-a', true)
    const append = vi.fn(async () => ({ lastSeq: 14 }))
    vi.mocked(getDesktopBridge).mockReturnValue({ events: { append, read: async () => ({ events: [
      { seq: 11, canvasId: 'scene-2', type: 'canvas.snapshot.restored', payload: { snapshot: snapshot() } },
      { seq: 12, canvasId: 'scene-1', type: 'canvas.node.moved', payload: { nodeId: 'project-a-node', position: { x: 123, y: 456 } } },
      { seq: 13, canvasId: 'scene-2', type: 'canvas.node.added', payload: { node: snapshot('recovered-other').nodes[0] } },
    ] }) } } as unknown as NonNullable<ReturnType<typeof getDesktopBridge>>)
    await replayCanvasEventTailAndSealGenesis('project-a', payload)
    expect(useGenerationCanvasStore.getState().nodes).toMatchObject([{ id: 'project-a-node', position: { x: 123, y: 456 } }])
    expect(useProjectCanvasStore.getState().canvases[1].snapshot.nodes).toMatchObject([{ id: 'recovered-other' }])
    expect(getCanvasEventLastSeq()).toBe(13)
    await vi.advanceTimersByTimeAsync(50)
    expect(append).toHaveBeenCalledWith('project-a', expect.arrayContaining([expect.objectContaining({ canvasId: 'scene-1', source: 'runtime' })]))
  })
  it('ignores a delayed old project read after the next project is hydrated', async () => {
    vi.useFakeTimers()
    setCanvasEventProjectIdProvider(() => useProjectCanvasStore.getState().projectId)
    const payload = open('old-project')
    let finish!: (value: { events: unknown[] }) => void
    const read = vi.fn(() => new Promise(resolve => { finish = resolve }))
    vi.mocked(getDesktopBridge).mockReturnValue({ events: { read, append: vi.fn() } } as unknown as NonNullable<ReturnType<typeof getDesktopBridge>>)
    const emitted = vi.fn()
    setCanvasEventSinkForTests(emitted)
    const replay = replayCanvasEventTailAndSealGenesis('old-project', payload)
    open('next-project')
    finish({ events: [{ seq: 11, type: 'canvas.snapshot.restored', payload: { snapshot: snapshot() } }] })
    await replay
    expect(useGenerationCanvasStore.getState().nodes[0].id).toBe('next-project-node')
    expect(emitted).not.toHaveBeenCalled()
  })
})
