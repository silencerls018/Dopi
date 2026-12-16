import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorkbenchProjectSummary } from '../project/projectRecordSchema'

const mocks = vi.hoisted(() => ({
  swr: vi.fn(), mutate: vi.fn(), refresh: vi.fn(), effect: vi.fn(),
  list: vi.fn(), listAsync: vi.fn(), save: vi.fn(), rename: vi.fn(),
}))
vi.mock('react', () => ({ default: { useCallback: (fn: unknown) => fn, useEffect: mocks.effect } }))
vi.mock('swr', () => ({ default: mocks.swr, mutate: mocks.mutate }))
vi.mock('../../desktop/bridge', () => ({ getDesktopBridge: () => ({ projects: { rename: mocks.rename } }) }))
vi.mock('../project/projectRepository', () => ({
  listLocalProjects: mocks.list, listLocalProjectsAsync: mocks.listAsync,
  saveLocalProject: mocks.save, createLocalProject: vi.fn(), deleteLocalProject: vi.fn(),
  readLocalProject: vi.fn(), readLocalProjectAsync: vi.fn(), renameLocalProject: vi.fn(),
  saveLocalProjectRecordAsync: vi.fn(),
}))
vi.mock('../project/projectCoverDerive', () => ({ deriveProjectCoverFromRaw: () => ({ imageUrls: [] }) }))
vi.mock('../assets/useAllProjectAssets', () => ({ refreshAllProjectAssets: vi.fn() }))

// React and SWR are mocked; repeated calls exercise the renderer IO contract.
import { renameLocalProject, saveLocalProject, useLocalProjects as renderProjectsForTest } from './localProjectStore'
import { createDefaultWorkbenchProjectPayload } from '../project/projectRecordSchema'

beforeEach(() => {
  vi.clearAllMocks()
  mocks.refresh.mockResolvedValue([])
  mocks.mutate.mockResolvedValue(undefined)
  mocks.swr.mockReturnValue({ data: undefined, mutate: mocks.refresh })
  mocks.listAsync.mockResolvedValue([])
})

describe('project list renderer IO contract', () => {
  it('delays switcher refreshes in the studio, coalesces focus events and stops on exit', () => {
    vi.useFakeTimers()
    const host = new EventTarget()
    vi.stubGlobal('window', host)
    vi.stubGlobal('document', Object.assign(new EventTarget(), { hidden: false }))
    try {
      const { refreshProjects } = renderProjectsForTest(true)
      const dispose = mocks.effect.mock.lastCall![0]()
      expect(mocks.swr.mock.lastCall![2].revalidateOnFocus).toBe(false)
      document.dispatchEvent(new Event('visibilitychange'))
      host.dispatchEvent(new Event('focus'))
      vi.advanceTimersByTime(200)
      expect(mocks.refresh).not.toHaveBeenCalled()
      vi.advanceTimersByTime(100)
      expect(mocks.refresh).toHaveBeenCalledOnce()
      refreshProjects()
      expect(mocks.refresh).toHaveBeenCalledTimes(2)
      host.dispatchEvent(new Event('focus'))
      vi.advanceTimersByTime(500)
      expect(mocks.refresh).toHaveBeenCalledTimes(2)
      dispose()
      vi.runAllTimers()
      expect(mocks.refresh).toHaveBeenCalledTimes(2)
    } finally {
      vi.unstubAllGlobals()
      vi.useRealTimers()
    }
  })

  it('publishes rename metadata and ignores a late autosave receipt with the old title', async () => {
    const original = { id: 'p1', name: 'Old', updatedAt: 100, createdAt: 10, revision: 5, thumbnail: 'cover' }
    mocks.rename.mockResolvedValue({ id: 'p1', name: 'New', rootPath: '/projects/New', revision: 6, updatedAt: 110, savedAt: 110 })
    await renameLocalProject('p1', 'New')
    expect(mocks.rename).toHaveBeenCalledWith('p1', 'New')
    const renamed = mocks.mutate.mock.lastCall![1]([original])
    expect(renamed[0]).toMatchObject({ name: 'New', rootPath: '/projects/New', thumbnail: 'cover' })
    mocks.save.mockReturnValue(original)
    saveLocalProject('p1', createDefaultWorkbenchProjectPayload())
    expect(mocks.mutate.mock.lastCall![1](renamed)).toEqual(renamed)
  })
  it('does not read projects while rendering, including repeated renders', () => {
    for (let n = 0; n < 30; n++) expect(renderProjectsForTest().projects).toEqual([])
    expect(mocks.list).not.toHaveBeenCalled()
    expect(mocks.listAsync).not.toHaveBeenCalled()
    const [, , options] = mocks.swr.mock.lastCall!
    expect(options).not.toHaveProperty('fallbackData')
    expect(options.revalidateOnFocus).toBe(true)
  })

  it('fetches asynchronously and manual refresh asks SWR to revalidate', async () => {
    const hook = renderProjectsForTest()
    const [, fetcher] = mocks.swr.mock.lastCall!
    await fetcher()
    hook.refreshProjects()
    expect(mocks.listAsync).toHaveBeenCalledTimes(1)
    expect(mocks.refresh).toHaveBeenCalledWith()
    expect(mocks.list).not.toHaveBeenCalled()
  })

  it('updates only the saved summary when cached; refreshes asynchronously if not loaded', () => {
    const saved = { id: 'saved', name: 'Saved', createdAt: 1, updatedAt: 3, version: 1 }
    mocks.save.mockReturnValue(saved)
    saveLocalProject('saved', createDefaultWorkbenchProjectPayload())
    const [, update, options] = mocks.mutate.mock.lastCall!
    const other: WorkbenchProjectSummary = { id: 'other', name: 'Other', createdAt: 1, updatedAt: 1 }
    const result = update([other])
    expect(result.map((item: WorkbenchProjectSummary) => item.id)).toEqual(['saved', 'other'])
    expect(options.revalidate(result)).toBe(false)
    expect(update(undefined)).toBeUndefined()
    expect(options.revalidate(undefined)).toBe(true)
    expect(mocks.list).not.toHaveBeenCalled()
  })
})
