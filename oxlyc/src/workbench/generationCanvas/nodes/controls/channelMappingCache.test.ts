import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
const api = vi.hoisted(() => ({ listMappings: vi.fn(), listMappingsAsync: vi.fn() }))
vi.mock('../../../../desktop/bridge', () => ({ getDesktopBridge: () => ({ modelCatalog: api }) }))
import { getChannelMappingSnapshot, invalidateChannelMappings, loadChannelMappings, subscribeChannelMappings } from './channelMappingCache'

const cleanups: Array<() => void> = []
beforeEach(() => {
  vi.stubGlobal('window', new EventTarget())
  vi.clearAllMocks()
  invalidateChannelMappings()
  api.listMappingsAsync.mockResolvedValue([])
})
afterEach(() => { cleanups.splice(0).forEach((dispose) => dispose()); vi.unstubAllGlobals() })
describe('shared channel mappings', () => {
  it('does no IO on snapshot reads, deduplicates mounts and reuses after remount', async () => {
    getChannelMappingSnapshot(); getChannelMappingSnapshot()
    expect(api.listMappingsAsync).not.toHaveBeenCalled()
    const off = subscribeChannelMappings(vi.fn())
    cleanups.push(subscribeChannelMappings(vi.fn()))
    await loadChannelMappings(); off()
    cleanups.push(subscribeChannelMappings(vi.fn()))
    await loadChannelMappings()
    expect(api.listMappingsAsync).toHaveBeenCalledTimes(1)
    expect(api.listMappings).not.toHaveBeenCalled()
  })
  it('invalidates while unmounted and refreshes on the next selection', async () => {
    const off = subscribeChannelMappings(vi.fn())
    await loadChannelMappings(); off()
    window.dispatchEvent(new Event('oxlyc-model-catalog-changed'))
    expect(getChannelMappingSnapshot()).toBeNull()
    cleanups.push(subscribeChannelMappings(vi.fn()))
    await loadChannelMappings()
    expect(api.listMappingsAsync).toHaveBeenCalledTimes(2)
  })
  it('ignores old responses after a catalog change', async () => {
    let resolve!: (value: unknown[]) => void
    api.listMappingsAsync.mockReturnValueOnce(new Promise((done) => { resolve = done }))
    const old = loadChannelMappings()
    await Promise.resolve()
    invalidateChannelMappings()
    api.listMappingsAsync.mockResolvedValueOnce([{ id: 'new' }])
    await loadChannelMappings()
    resolve([{ id: 'old' }]); await old
    expect(getChannelMappingSnapshot()).toEqual([{ id: 'new' }])
  })
  it('can retry after failure without calling sync IPC', async () => {
    api.listMappingsAsync.mockRejectedValueOnce(new Error('IO failed'))
    await loadChannelMappings()
    expect(getChannelMappingSnapshot()).toBeNull()
    await loadChannelMappings()
    expect(getChannelMappingSnapshot()).toEqual([])
    expect(api.listMappings).not.toHaveBeenCalled()
  })
})
