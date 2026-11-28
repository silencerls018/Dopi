import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorkbenchProjectSummary } from '../project/projectRecordSchema'

const mocks = vi.hoisted(() => ({
  swr: vi.fn(), mutate: vi.fn(), refresh: vi.fn(),
  list: vi.fn(), listAsync: vi.fn(), save: vi.fn(),
}))
vi.mock('react', () => ({ default: { useCallback: (fn: unknown) => fn } }))
vi.mock('swr', () => ({ default: mocks.swr, mutate: mocks.mutate }))
vi.mock('../project/projectRepository', () => ({
  listLocalProjects: mocks.list, listLocalProjectsAsync: mocks.listAsync,
  saveLocalProject: mocks.save, createLocalProject: vi.fn(), deleteLocalProject: vi.fn(),
  readLocalProject: vi.fn(), readLocalProjectAsync: vi.fn(), renameLocalProject: vi.fn(),
  saveLocalProjectRecordAsync: vi.fn(),
}))
vi.mock('../project/projectCoverDerive', () => ({ deriveProjectCoverFromRaw: () => ({ imageUrls: [] }) }))
vi.mock('../assets/useAllProjectAssets', () => ({ refreshAllProjectAssets: vi.fn() }))

// React and SWR are mocked; repeated calls exercise the renderer IO contract.
import { saveLocalProject, useLocalProjects as renderProjectsForTest } from './localProjectStore'
import { createDefaultWorkbenchProjectPayload } from '../project/projectRecordSchema'

beforeEach(() => {
  vi.clearAllMocks()
  mocks.refresh.mockResolvedValue([])
  mocks.mutate.mockResolvedValue(undefined)
  mocks.swr.mockReturnValue({ data: undefined, mutate: mocks.refresh })
  mocks.listAsync.mockResolvedValue([])
})

describe('project list renderer IO contract', () => {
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
