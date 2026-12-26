import { describe, expect, it, vi } from 'vitest'
import { createDoubaoCanvasConnection, createDoubaoCanvasModelInventory } from './doubaoModelInventory'
import { invalidateNativeAccount } from '../nativeAccountGuard'
vi.mock('../doubaoAgent/runtime', () => ({ discoverDoubaoLocation: async () => null, probeDoubao: vi.fn(), doubaoConnectionStatus: vi.fn() }))
const location = { executablePath: 'doubao.exe', dataDir: 'data' }
const inventory = { account: 'a'.repeat(64), version: '1', models: [{ id: '快速', name: '快速', nativeId: '0', isDefault: true, protocol: { key: '0', ndt: 0, provider: '' } }] }

describe('Doubao native canvas model inventory', () => {
  it('reuses a single-flight live catalog across inventory and turns; force or expiry probes again', async () => {
    let now = 100
    const probe = vi.fn(async () => inventory), check = vi.fn(async () => ({ available: true }))
    const dependencies = { resolve: () => location, probe, check, now: () => now }
    const connection = createDoubaoCanvasConnection(dependencies)
    const read = createDoubaoCanvasModelInventory({ ...dependencies, connection })
    const [first] = await Promise.all([read(false), read(false), connection()])
    expect(first.accountKey).toBe(inventory.account)
    expect(first.models).toEqual([{ id: '快速', name: '快速', isDefault: true }])
    expect(first).toHaveProperty('capabilityNote', expect.stringContaining('不支持直接读图、本机终端'))
    expect(probe).toHaveBeenCalledOnce()
    await read(false); expect(check).toHaveBeenCalledOnce()
    probe.mockResolvedValueOnce({ ...inventory, account: 'b'.repeat(64) })
    expect((await read(true)).accountKey).toBe('b'.repeat(64)); expect(probe).toHaveBeenCalledTimes(2)
    now += 300_001; await connection(); expect(probe).toHaveBeenCalledTimes(3)
  })
  it('reports a closed client honestly and never probes or launches it', async () => {
    const probe = vi.fn(async () => inventory)
    const read = createDoubaoCanvasModelInventory({ resolve: () => location, check: async () => ({ available: false }), probe })
    expect(await read(false)).toMatchObject({ installed: true, loggedIn: false, models: [], message: expect.stringContaining('打开豆包并连接') })
    expect(probe).not.toHaveBeenCalled()
  })
  it('awaits discovery once per read and drops the old account when the desktop disappears', async () => {
    const resolve = vi.fn<() => Promise<typeof location | null>>().mockResolvedValue(location)
    const probe = vi.fn(async () => inventory)
    const read = createDoubaoCanvasModelInventory({ resolve, probe, check: async () => ({ available: true }) })
    expect((await read(true)).accountKey).toBe(inventory.account)
    resolve.mockResolvedValueOnce(null)
    expect(await read(false)).toMatchObject({ installed: false, loggedIn: false, models: [] })
    probe.mockResolvedValueOnce({ ...inventory, account: 'b'.repeat(64) })
    expect((await read(false)).accountKey).toBe('b'.repeat(64))
    expect(resolve.mock.calls).toEqual([[true], [false], [false]])
    invalidateNativeAccount('doubao')
    expect((await read(false)).accountKey).toBe(inventory.account)
  })
  it('verifies the new account after an older background probe finishes', async () => {
    let finish!: (value: typeof inventory) => void
    const next = { ...inventory, account: 'b'.repeat(64) }
    const probe = vi.fn(async () => next).mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    const read = createDoubaoCanvasModelInventory({ resolve: () => location, check: async () => ({ available: true }), probe })
    const background = read(false)
    await vi.waitFor(() => expect(probe).toHaveBeenCalledOnce())
    const userChecks = [read(true), read(true)]
    finish(inventory)
    expect((await background).accountKey).toBe(inventory.account)
    for (const result of await Promise.all(userChecks)) expect(result.accountKey).toBe(next.account)
    expect(probe).toHaveBeenCalledTimes(2)
  })
  it('invalidates cache on failed force refresh and on a changed executable', async () => {
    let executablePath = 'first.exe'
    const probe = vi.fn(async () => inventory), check = vi.fn(async () => ({ available: true }))
    const connection = createDoubaoCanvasConnection({ resolve: () => ({ ...location, executablePath }), probe, check })
    await connection(); executablePath = 'second.exe'; await connection()
    expect(probe).toHaveBeenCalledTimes(2)
    check.mockRejectedValueOnce(new Error('offline'))
    await expect(connection(true)).rejects.toThrow('offline')
    await connection(); expect(probe).toHaveBeenCalledTimes(3)
  })
})
