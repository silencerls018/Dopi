import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getDesktopBridge } from '../../desktop/bridge'
import { listLocalProjectsAsync } from './projectRepository'

vi.mock('../../desktop/bridge', () => ({ getDesktopBridge: vi.fn() }))
beforeEach(() => vi.clearAllMocks())

describe('listLocalProjectsAsync', () => {
  it('uses async IPC, sorts without modifying the bridge result', async () => {
    const records = [{ id: 'old', updatedAt: 1 }, { id: 'new', updatedAt: 2 }]
    const list = vi.fn(() => { throw new Error('sync IPC forbidden') })
    const listAsync = vi.fn().mockResolvedValue(records)
    vi.mocked(getDesktopBridge).mockReturnValue({ projects: { list, listAsync } } as never)
    expect((await listLocalProjectsAsync()).map((item) => item.id)).toEqual(['new', 'old'])
    expect(records.map((item) => item.id)).toEqual(['old', 'new'])
    expect(list).not.toHaveBeenCalled()
  })
  it('propagates IO errors without retrying through blocking IPC', async () => {
    const list = vi.fn()
    vi.mocked(getDesktopBridge).mockReturnValue({ projects: {
      list, listAsync: vi.fn().mockRejectedValue(new Error('disk unavailable')),
    } } as never)
    await expect(listLocalProjectsAsync()).rejects.toThrow('disk unavailable')
    expect(list).not.toHaveBeenCalled()
  })
  it('retains compatibility with old desktop bridges', async () => {
    const list = vi.fn(() => [])
    vi.mocked(getDesktopBridge).mockReturnValue({ projects: { list } } as never)
    expect(await listLocalProjectsAsync()).toEqual([])
    expect(list).toHaveBeenCalledTimes(1)
  })
})
