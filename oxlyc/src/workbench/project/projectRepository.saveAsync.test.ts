import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getDesktopBridge } from '../../desktop/bridge'
import { saveLocalProject, saveLocalProjectAsync } from './projectRepository'
import { createDefaultWorkbenchProjectPayload, type WorkbenchProjectRecordV1 } from './projectRecordSchema'

vi.mock('../../desktop/bridge', () => ({ getDesktopBridge: vi.fn() }))
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}
let disk: WorkbenchProjectRecordV1
const api = { read: vi.fn(), save: vi.fn(), readAsync: vi.fn(), saveAsync: vi.fn() }
beforeEach(() => {
  vi.clearAllMocks()
  disk = { id: 'test', name: 'Original', version: 1, createdAt: 1, updatedAt: 1,
    revision: 4, thumbStyle: 'warm', seedKey: 'example', payload: createDefaultWorkbenchProjectPayload() }
  api.read.mockImplementation(() => disk)
  api.save.mockImplementation((_id, record) => (disk = record))
  api.readAsync.mockImplementation(async () => disk)
  api.saveAsync.mockImplementation(async (_id, record) => (disk = record))
  vi.mocked(getDesktopBridge).mockReturnValue({ projects: api } as never)
})
afterEach(() => vi.useRealTimers())

describe('asynchronous canvas persistence', () => {
  it('keeps the synchronous save format and metadata without sync IPC', async () => {
    vi.useFakeTimers(); vi.setSystemTime(1000)
    const before = disk
    const asyncSaved = await saveLocalProjectAsync('test', disk.payload, 'New')
    expect(api.read).not.toHaveBeenCalled()
    expect(api.save).not.toHaveBeenCalled()
    disk = before
    expect(saveLocalProject('test', before.payload, 'New')).toEqual(asyncSaved)
    expect(asyncSaved).toMatchObject({ revision: 5, createdAt: 1, seedKey: 'example', thumbStyle: 'warm' })
  })
  it('serializes read-modify-write and does not overwrite newer saves with older ones', async () => {
    const gate = deferred<WorkbenchProjectRecordV1>()
    api.readAsync.mockReturnValueOnce(gate.promise)
    const first = saveLocalProjectAsync('test', disk.payload, 'First')
    const second = saveLocalProjectAsync('test', disk.payload, 'Second')
    expect(api.readAsync).toHaveBeenCalledTimes(1)
    gate.resolve(disk)
    await Promise.all([first, second])
    expect(disk).toMatchObject({ name: 'Second', revision: 6 })
    expect(api.saveAsync).toHaveBeenCalledTimes(2)
  })
  it('does not let an old in-flight read write after a synchronous unload save', async () => {
    const gate = deferred<WorkbenchProjectRecordV1>()
    const old = disk
    api.readAsync.mockReturnValueOnce(gate.promise)
    const first = saveLocalProjectAsync('test', disk.payload, 'Stale')
    const second = saveLocalProjectAsync('test', disk.payload, 'Also stale')
    const final = saveLocalProject('test', disk.payload, 'Final on unload')
    gate.resolve(old)
    expect(await first).toEqual(final)
    expect(await second).toEqual(final)
    expect(api.saveAsync).not.toHaveBeenCalled()
    expect(disk.name).toBe('Final on unload')
  })
  it('reports a failed save, then allows the next save without blocking fallback', async () => {
    api.saveAsync.mockRejectedValueOnce(new Error('disk full'))
    await expect(saveLocalProjectAsync('test', disk.payload)).rejects.toThrow('disk full')
    await saveLocalProjectAsync('test', disk.payload, 'Retry')
    expect(disk.name).toBe('Retry')
    expect(api.save).not.toHaveBeenCalled()
  })
})
