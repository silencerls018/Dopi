import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ProductionRun } from '../../../electron/productionRun/productionRunTypes'
import { useProductionRunStore } from './productionRunStore'

const api = vi.hoisted(() => ({ list: vi.fn(), read: vi.fn(), events: vi.fn() }))
vi.mock('./productionRunApi', () => ({ productionRunApi: api }))

function run(status: ProductionRun['status'] = 'running', projectId = 'project-1'): ProductionRun {
  return {
    schemaVersion: 1, runId: 'run-1', projectId, status, revision: 1, snapshotCursor: 3,
    stageId: 'production', playbook: { name: 'fixture', version: '1' }, origin: { host: 'fixture' },
    policy: { mode: 'guided', trustedHosts: [], allowedProviders: [], allowedModels: [], maxSpend: null, maxAttemptsPerJob: 1, minimizeUploads: true },
    budget: { currency: 'CNY', authorized: 0, reserved: 0, actual: 0, unsettled: 0 },
    planVersion: 1, stages: [], gates: [], jobs: [], artifacts: [],
    createdAt: '2026-11-02T00:00:00.000Z', updatedAt: '2026-11-02T00:00:00.000Z',
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}

async function load(value = run()) {
  api.list.mockResolvedValue([value])
  api.read.mockResolvedValue(value)
  await useProductionRunStore.getState().load(value.projectId)
}

beforeEach(() => {
  useProductionRunStore.getState().reset()
  vi.resetAllMocks()
  api.events.mockResolvedValue([])
})

describe('production run polling lifecycle', () => {
  it('queries a project with no run once, then performs no snapshot read or event polls', async () => {
    api.list.mockResolvedValue([])
    await useProductionRunStore.getState().load('project-1')
    await useProductionRunStore.getState().poll()
    await useProductionRunStore.getState().poll()
    expect(api.list).toHaveBeenCalledTimes(1)
    expect(api.read).not.toHaveBeenCalled()
    expect(api.events).not.toHaveBeenCalled()
    expect(useProductionRunStore.getState().run).toBeNull()
  })
  it.each(['completed', 'cancelled'] as const)('keeps historical %s runs readable without polling them', async status => {
    await load(run(status))
    const before = useProductionRunStore.getState()
    await before.poll()
    expect(api.events).not.toHaveBeenCalled()
    expect(useProductionRunStore.getState()).toBe(before)
    expect(before.run?.status).toBe(status)
  })

  it('does not notify subscribers for an active run with no new events', async () => {
    await load()
    const listener = vi.fn()
    const unsubscribe = useProductionRunStore.subscribe(listener)
    await useProductionRunStore.getState().poll()
    unsubscribe()
    expect(api.events).toHaveBeenCalledWith('project-1', 'run-1', 3)
    expect(listener).not.toHaveBeenCalled()
  })

  it('shares an in-flight poll instead of issuing overlapping requests', async () => {
    await load()
    const events = deferred<never[]>()
    api.events.mockReturnValue(events.promise)
    const first = useProductionRunStore.getState().poll()
    const second = useProductionRunStore.getState().poll()
    expect(api.events).toHaveBeenCalledTimes(1)
    events.resolve([])
    await Promise.all([first, second])
    await useProductionRunStore.getState().poll()
    expect(api.events).toHaveBeenCalledTimes(2)
  })

  it('refreshes a new revision and stops querying after its terminal transition', async () => {
    await load()
    api.events.mockResolvedValue([{ cursor: 4, runRevision: 2 }])
    api.read.mockResolvedValue({ ...run('completed'), revision: 2, snapshotCursor: 4 })
    await useProductionRunStore.getState().poll()
    expect(useProductionRunStore.getState().run?.status).toBe('completed')
    expect(useProductionRunStore.getState().cursor).toBe(4)
    await useProductionRunStore.getState().poll()
    expect(api.events).toHaveBeenCalledTimes(1)
  })

  it('ignores an old poll error after switching projects', async () => {
    await load()
    const old = deferred<never[]>()
    api.events.mockReturnValue(old.promise)
    const pending = useProductionRunStore.getState().poll()
    await load(run('running', 'project-2'))
    old.reject(new Error('old project failure'))
    await pending
    expect(useProductionRunStore.getState().projectId).toBe('project-2')
    expect(useProductionRunStore.getState().error).toBeNull()
  })

  it('ignores a delayed poll refresh after reloading the same project', async () => {
    await load()
    const old = deferred<ProductionRun>()
    api.events.mockResolvedValue([{ cursor: 4, runRevision: 2 }])
    api.read.mockReturnValueOnce(old.promise)
    const pending = useProductionRunStore.getState().poll()
    await Promise.resolve()
    await load({ ...run(), revision: 5, snapshotCursor: 8 })
    old.resolve({ ...run('completed'), revision: 2, snapshotCursor: 4 })
    await pending
    expect(useProductionRunStore.getState().run?.revision).toBe(5)
    expect(useProductionRunStore.getState().cursor).toBe(8)
  })

  it('does not restore an older load after a second load of the same project', async () => {
    const old = deferred<ProductionRun[]>()
    api.list.mockReturnValueOnce(old.promise)
    const pending = useProductionRunStore.getState().load('project-1')
    await load({ ...run(), revision: 5 })
    old.resolve([run('completed')])
    await pending
    expect(useProductionRunStore.getState().run?.revision).toBe(5)
    expect(api.read).toHaveBeenCalledTimes(1)
  })

  it('leaves a reset store empty when an outstanding poll rejects', async () => {
    await load()
    const old = deferred<never[]>()
    api.events.mockReturnValue(old.promise)
    const pending = useProductionRunStore.getState().poll()
    useProductionRunStore.getState().reset()
    old.reject(new Error('cancelled session'))
    await pending
    expect(useProductionRunStore.getState()).toMatchObject({ projectId: null, run: null, error: null })
  })
})
