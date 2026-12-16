import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AssetRef } from './assetTypes'
import { refreshAllProjectAssets, subscribeAllProjectAssets } from './useAllProjectAssets'

const api = vi.hoisted(() => ({
  activeProjectId: 'p',
  projects: { listAsync: vi.fn(), list: vi.fn() },
  assets: { list: vi.fn(), onUpdated: vi.fn() },
}))
vi.mock('../../desktop/bridge', () => ({ getDesktopBridge: () => api }))
vi.mock('../../desktop/activeProject', () => ({
  getDesktopActiveProjectId: () => api.activeProjectId,
  subscribeDesktopActiveProjectIdChange: () => () => undefined,
}))
type Snapshot = { assets: AssetRef[]; loading: boolean }
const cleanups: Array<() => void> = []
function listen(key: string | readonly [string, string] = 'test') {
  let state: Snapshot = { assets: [], loading: true }
  const updates: Snapshot[] = []
  cleanups.push(subscribeAllProjectAssets(key, { next: (_error, value) => {
    state = typeof value === 'function' ? value(state) as Snapshot : value as Snapshot
    updates.push(state)
  } }))
  return { get state() { return state }, updates }
}
function asset(id: string, projectId = 'p') {
  return { id, projectId, name: `${id}.png`, data: { relativePath: `${id}.png`, mediaType: 'image' } }
}
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}
beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  vi.stubGlobal('window', Object.assign(new EventTarget(), {
    requestAnimationFrame: (callback: () => void) => setTimeout(callback, 16),
    cancelAnimationFrame: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
  }))
  api.projects.listAsync.mockResolvedValue([{ id: 'p' }])
  api.assets.list.mockResolvedValue({ items: [asset('a')], cursor: null })
  api.assets.onUpdated.mockReturnValue(vi.fn())
})
afterEach(() => { cleanups.splice(0).forEach((dispose) => dispose()); vi.useRealTimers(); vi.unstubAllGlobals() })

describe('shared all-project asset subscription', () => {
  it('reads every page of the requested project and ignores files and notifications from other projects', async () => {
    const lastPage = deferred<{ items: ReturnType<typeof asset>[]; cursor: null }>()
    const distant = { ...asset('透明素材'), data: { relativePath: '1-22/images/透明素材.png', mediaType: 'image' } }
    api.assets.list.mockResolvedValueOnce({ items: [asset('early')], cursor: 'next' }).mockReturnValueOnce(lastPage.promise)
    const view = listen(['test', 'p'])
    await vi.advanceTimersByTimeAsync(120)
    expect(view.state.loading).toBe(true)
    expect(view.state.assets.map(item => item.name)).toEqual(['early.png'])
    lastPage.resolve({ items: [asset('透明素材', 'q'), distant], cursor: null })
    await vi.runAllTimersAsync()
    expect(view.state.loading).toBe(false)
    expect(view.state.assets.map(item => item.id)).toEqual(expect.arrayContaining(['p:early.png', 'p:1-22/images/透明素材.png']))
    expect(view.state.assets).toHaveLength(2)
    api.assets.onUpdated.mock.calls[0][0]({ projectId: 'q' })
    refreshAllProjectAssets('q')
    await vi.runAllTimersAsync()
    expect(api.assets.list.mock.calls.map(([input]) => [input.projectId, input.cursor])).toEqual([['p', null], ['p', 'next']])
    expect(api.projects.listAsync).not.toHaveBeenCalled()
    expect(api.projects.list).not.toHaveBeenCalled()
    refreshAllProjectAssets('p')
    expect(view.state.loading).toBe(true)
  })
  it('refreshes only the project named in an asset update, retaining other project assets', async () => {
    api.projects.listAsync.mockResolvedValue([{ id: 'p' }, { id: 'q' }])
    api.assets.list.mockImplementation(async ({ projectId }) => ({ items: [asset('old', projectId)], cursor: null }))
    const view = listen()
    await vi.runAllTimersAsync()
    api.assets.list.mockClear()
    api.assets.list.mockImplementation(async ({ projectId }) => ({ items: [asset('new', projectId)], cursor: null }))
    api.assets.onUpdated.mock.calls[0][0]({ projectId: 'q' })
    await vi.runAllTimersAsync()
    expect(api.assets.list.mock.calls.map(([input]) => input.projectId)).toEqual(['q'])
    expect(view.state.assets.map((item) => item.id).sort()).toEqual(['p:old.png', 'q:new.png'])
    api.assets.list.mockClear()
    refreshAllProjectAssets('q')
    await vi.runAllTimersAsync()
    expect(api.assets.list.mock.calls.map(([input]) => input.projectId)).toEqual(['q'])
  })
  it('rechecks the active project on focus, then stale background projects; manual refresh bypasses freshness', async () => {
    api.projects.listAsync.mockResolvedValue([{ id: 'p' }, { id: 'q' }])
    api.assets.list.mockImplementation(async ({ projectId }) => ({ items: [asset('a', projectId)], cursor: null }))
    listen()
    await vi.runAllTimersAsync()
    api.assets.list.mockClear()
    window.dispatchEvent(new Event('focus'))
    await vi.runAllTimersAsync()
    expect(api.assets.list.mock.calls.map(([input]) => input.projectId)).toEqual(['p'])
    api.assets.list.mockClear()
    await vi.advanceTimersByTimeAsync(30_000)
    window.dispatchEvent(new Event('focus'))
    await vi.runAllTimersAsync()
    expect(api.assets.list.mock.calls.map(([input]) => input.projectId)).toEqual(['p', 'q'])
    api.assets.list.mockClear()
    refreshAllProjectAssets()
    await vi.runAllTimersAsync()
    expect(api.assets.list.mock.calls.map(([input]) => input.projectId)).toEqual(['p', 'q'])
  })
  it('does not discard completed projects or rescan them when another project changes during loading', async () => {
    api.projects.listAsync.mockResolvedValue([{ id: 'p' }, { id: 'q' }])
    const stale = deferred<{ items: ReturnType<typeof asset>[]; cursor: null }>()
    api.assets.list.mockResolvedValueOnce({ items: [asset('ready')], cursor: null })
      .mockReturnValueOnce(stale.promise).mockResolvedValue({ items: [asset('new', 'q')], cursor: null })
    const view = listen()
    await vi.advanceTimersByTimeAsync(80)
    api.assets.onUpdated.mock.calls[0][0]({ projectId: 'q' })
    stale.resolve({ items: [asset('stale', 'q')], cursor: null })
    await vi.runAllTimersAsync()
    expect(api.assets.list.mock.calls.map(([input]) => input.projectId)).toEqual(['p', 'q', 'q'])
    expect(view.state.assets.map((item) => item.id).sort()).toEqual(['p:ready.png', 'q:new.png'])
  })
  it('revalidates after the entire subscription lifetime ends, even with a retained snapshot', async () => {
    let retained: Snapshot = { assets: [], loading: true }
    const next = (_error: unknown, value: unknown) => {
      retained = typeof value === 'function' ? value(retained) : value as Snapshot
    }
    for (const node of ['A', 'B', 'A']) {
      const dispose = subscribeAllProjectAssets(node, { next })
      expect(retained.loading).toBe(true)
      await vi.advanceTimersByTimeAsync(100)
      expect(retained.assets).toHaveLength(1)
      dispose()
    }
    // Leaving/re-entering a canvas should revalidate. Node switches no longer end
    // this lifetime: CanvasProjectAssetsSession retains it (production browser test).
    expect(api.projects.listAsync).toHaveBeenCalledTimes(3)
    expect(api.assets.list).toHaveBeenCalledTimes(3)
  })
  it('publishes early pages and loads every page without duplicating URLs', async () => {
    const final = deferred<{ items: ReturnType<typeof asset>[]; cursor: null }>()
    api.assets.list.mockResolvedValueOnce({ items: Array.from({ length: 500 }, (_, i) => asset(String(i))), cursor: 'second' })
      .mockReturnValueOnce(final.promise)
    const view = listen()
    await vi.advanceTimersByTimeAsync(110)
    expect(view.state.assets).toHaveLength(500)
    expect(view.state.loading).toBe(true)
    expect(api.assets.list).toHaveBeenNthCalledWith(2, { projectId: 'p', cursor: 'second', limit: 500 })
    final.resolve({ items: [asset('0'), ...Array.from({ length: 501 }, (_, i) => asset(String(i + 500)))], cursor: null })
    await vi.runAllTimersAsync()
    expect(view.state.assets).toHaveLength(1001)
    expect(view.state.loading).toBe(false)
    expect(api.projects.list).not.toHaveBeenCalled()
  })

  it('coalesces focus events, keeps the full previous list and applies external changes once', async () => {
    const view = listen(['scope', 'p'])
    await vi.runAllTimersAsync()
    const previous = view.state.assets
    api.assets.list.mockClear()
    const last = deferred<{ items: ReturnType<typeof asset>[]; cursor: null }>()
    api.assets.list.mockResolvedValueOnce({ items: [asset('renamed')], cursor: 'next' }).mockReturnValueOnce(last.promise)
    for (let i = 0; i < 10; i++) window.dispatchEvent(new Event('focus'))
    await vi.advanceTimersByTimeAsync(16)
    expect(view.state.loading).toBe(false)
    expect(api.assets.list).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(200)
    expect(view.state.assets).toBe(previous)
    expect(api.assets.list).toHaveBeenCalledTimes(2)
    last.resolve({ items: [asset('new')], cursor: null })
    await vi.runAllTimersAsync()
    expect(view.state.assets.map(a => a.name).sort()).toEqual(['new.png', 'renamed.png'])
    expect(view.state.loading).toBe(false)
  })
  it('coalesces rapid refreshes and never publishes an invalidated in-flight page', async () => {
    const stale = deferred<{ items: ReturnType<typeof asset>[]; cursor: null }>()
    api.assets.list.mockReturnValueOnce(stale.promise).mockResolvedValue({ items: [asset('new')], cursor: null })
    const view = listen()
    await vi.advanceTimersByTimeAsync(80)
    for (let index = 0; index < 20; index++) refreshAllProjectAssets()
    stale.resolve({ items: [asset('stale')], cursor: null })
    await vi.runAllTimersAsync()
    expect(api.projects.listAsync).toHaveBeenCalledTimes(2)
    expect(view.updates.some((state) => state.assets.some((item) => item.name === 'stale.png'))).toBe(false)
    expect(view.state.assets.map((item) => item.name)).toEqual(['new.png'])
  })
  it('keeps failed projects, removes deleted projects and refreshes successful ones', async () => {
    api.projects.listAsync.mockResolvedValue([{ id: 'p' }, { id: 'q' }, { id: 'deleted' }])
    api.assets.list.mockImplementation(async ({ projectId }) => ({ items: [asset('old', projectId)], cursor: null }))
    const view = listen()
    await vi.runAllTimersAsync()
    expect(view.state.assets).toHaveLength(3)
    api.projects.listAsync.mockResolvedValue([{ id: 'p' }, { id: 'q' }])
    api.assets.list.mockImplementation(async ({ projectId }) => {
      if (projectId === 'q') throw new Error('disk unavailable')
      return { items: [asset('new', projectId)], cursor: null }
    })
    refreshAllProjectAssets()
    await vi.runAllTimersAsync()
    expect(view.state.assets.map((item) => item.id).sort()).toEqual(['p:new.png', 'q:old.png'])
    expect(view.state.loading).toBe(false)
  })
  it('retains the last successful snapshot when project enumeration fails', async () => {
    const view = listen()
    await vi.runAllTimersAsync()
    const previous = view.state.assets
    api.projects.listAsync.mockRejectedValue(new Error('temporarily unavailable'))
    refreshAllProjectAssets()
    await vi.runAllTimersAsync()
    expect(view.state.assets).toBe(previous)
    expect(view.state.loading).toBe(false)
  })
  it('responds to cross-project asset broadcasts and focus; unsubscribes completely', async () => {
    listen()
    await vi.runAllTimersAsync()
    api.assets.onUpdated.mock.calls[0][0]({ projectId: 'another-project' })
    await vi.runAllTimersAsync()
    window.dispatchEvent(new Event('focus'))
    await vi.runAllTimersAsync()
    expect(api.projects.listAsync).toHaveBeenCalledTimes(3)
    cleanups.splice(0).forEach((dispose) => dispose())
    expect(api.assets.onUpdated.mock.results[0].value).toHaveBeenCalledTimes(1)
    refreshAllProjectAssets()
    window.dispatchEvent(new Event('focus'))
    await vi.runAllTimersAsync()
    expect(api.projects.listAsync).toHaveBeenCalledTimes(3)
  })
  it('stops publishing and requesting more pages when the last consumer leaves', async () => {
    const page = deferred<{ items: ReturnType<typeof asset>[]; cursor: string }>()
    api.assets.list.mockReturnValue(page.promise)
    const view = listen()
    await vi.advanceTimersByTimeAsync(80)
    cleanups.splice(0).forEach((dispose) => dispose())
    const published = view.updates.length
    page.resolve({ items: [asset('late')], cursor: 'more' })
    await vi.runAllTimersAsync()
    expect(view.updates).toHaveLength(published)
    expect(api.assets.list).toHaveBeenCalledTimes(1)
  })
})
