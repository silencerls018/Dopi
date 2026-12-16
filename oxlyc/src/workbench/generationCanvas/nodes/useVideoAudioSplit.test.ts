import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { VideoAudioSplitBridge, VideoAudioSplitChange, VideoAudioSplitJob } from '../../../../electron/video/videoAudioSplitContract'
import { startVideoAudioSplitDelivery, useVideoAudioSplitStore } from './useVideoAudioSplit'

const context = vi.hoisted(() => ({ canvas: 'c', add: vi.fn(), save: vi.fn() }))
vi.mock('../../project/workbenchProjectSession', () => ({
  getActiveWorkbenchProjectId: () => 'p', isWorkbenchProjectPersistenceReady: () => true,
  persistActiveWorkbenchProjectNow: context.save,
}))
vi.mock('../../project/projectCanvasIdentity', () => ({ getActiveProjectCanvasIdentity: () => ({ id: context.canvas }) }))
vi.mock('../../project/projectCanvasStore', () => ({ useProjectCanvasStore: vi.fn() }))
vi.mock('./videoAudioSplitResult', () => ({ addVideoAudioSplitResult: context.add }))
vi.mock('../../../ui/toast', () => ({ toast: vi.fn() }))
vi.mock('../../../i18n', () => ({ default: { t: (key: string) => key } }))

const owner = { projectId: 'p', canvasId: 'c' }
const job = (requestId: string, state: VideoAudioSplitJob['state'] = 'success'): VideoAudioSplitJob => ({
  ...owner, requestId, state, sceneName: '1-1', sourceNodeId: 'node', sourceResultId: 'result', sourceUrl: 'source.mp4', startedAt: 1,
})
let stop: (() => void) | undefined
function fixture() {
  const list = vi.fn<VideoAudioSplitBridge['list']>().mockResolvedValue([])
  const acknowledge = vi.fn<VideoAudioSplitBridge['acknowledge']>().mockResolvedValue(undefined)
  const unsubscribe = vi.fn()
  let notify!: (change: VideoAudioSplitChange) => void
  const api: VideoAudioSplitBridge = {
    list, acknowledge, start: vi.fn(), cancel: vi.fn(), chooseTrack: vi.fn(),
    onChanged(callback) { notify = callback; return unsubscribe },
  }
  return { list, acknowledge, unsubscribe, notify: (change = owner) => notify(change),
    start() { stop = startVideoAudioSplitDelivery('p', 'c', api) } }
}
beforeEach(() => {
  vi.useFakeTimers()
  context.canvas = 'c'
  context.add.mockReset().mockReturnValue('added')
  context.save.mockReset().mockResolvedValue({ id: 'p' })
  useVideoAudioSplitStore.setState({ jobs: [] })
})
afterEach(() => { stop?.(); stop = undefined; vi.useRealTimers(); vi.restoreAllMocks() })

describe('video split delivery', () => {
  it('checks for previous receipts once, then wakes only for this project and canvas', async () => {
    const api = fixture()
    api.start()
    await vi.advanceTimersByTimeAsync(60_000)
    api.notify({ ...owner, projectId: 'other' })
    api.notify({ ...owner, canvasId: 'other' })
    await vi.advanceTimersByTimeAsync(1000)
    expect(api.list).toHaveBeenCalledOnce()
    expect(api.list).toHaveBeenCalledWith(owner)
    const result = job('wake')
    api.list.mockResolvedValueOnce([result])
    api.notify()
    await vi.advanceTimersByTimeAsync(500)
    expect(context.add).toHaveBeenCalledWith(result)
    expect(context.save).toHaveBeenCalledBefore(api.acknowledge)
    expect(api.acknowledge).toHaveBeenCalledWith(result)
  })

  it('coalesces notifications received during an outstanding read without losing the last update', async () => {
    const api = fixture()
    let finish!: (jobs: VideoAudioSplitJob[]) => void
    api.list.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
    api.start()
    await vi.advanceTimersByTimeAsync(100)
    api.notify(); api.notify()
    await vi.advanceTimersByTimeAsync(2000)
    expect(api.list).toHaveBeenCalledOnce()
    finish([])
    await vi.advanceTimersByTimeAsync(10_000)
    expect(api.list).toHaveBeenCalledTimes(2)
  })

  it('recovers from list failure and a missed completion event, retrying save without duplicating nodes', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const api = fixture(), result = job('retry')
    api.list.mockRejectedValueOnce(new Error('busy')).mockResolvedValueOnce([job('retry', 'running')])
      .mockResolvedValueOnce([result]).mockResolvedValueOnce([result])
    context.save.mockResolvedValueOnce(null)
    api.start()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(context.add).toHaveBeenCalledOnce()
    expect(context.save).toHaveBeenCalledTimes(2)
    expect(context.save.mock.invocationCallOrder[1]).toBeLessThan(api.acknowledge.mock.invocationCallOrder[0])
    expect(api.acknowledge).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('waits for the user to choose a track without polling', async () => {
    const api = fixture(), choosing = job('tracks', 'choosing')
    api.list.mockResolvedValueOnce([choosing])
    api.start()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(api.list).toHaveBeenCalledOnce()
    expect(useVideoAudioSplitStore.getState().jobs).toEqual([choosing])
    expect(api.acknowledge).not.toHaveBeenCalled()
  })

  it.each([true, false])('discards another canvas’s late results and stops pending work (queued=%s)', async queued => {
    const api = fixture()
    let finish!: (jobs: VideoAudioSplitJob[]) => void
    api.list.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
    api.start()
    await vi.advanceTimersByTimeAsync(100)
    if (queued) api.notify()
    context.canvas = 'other'
    finish([job('late')])
    await Promise.resolve()
    stop?.(); stop = undefined
    await vi.advanceTimersByTimeAsync(60_000)
    expect(api.unsubscribe).toHaveBeenCalledOnce()
    expect(api.list).toHaveBeenCalledOnce()
    expect(context.add).not.toHaveBeenCalled()
    expect(api.acknowledge).not.toHaveBeenCalled()
    expect(useVideoAudioSplitStore.getState().jobs).toEqual([])
  })
})
