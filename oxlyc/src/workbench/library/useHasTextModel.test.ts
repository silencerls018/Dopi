import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  effect: vi.fn(), set: vi.fn(), list: vi.fn(), desktop: vi.fn(),
}))
vi.mock('react', () => ({
  default: { useState: () => [null, mocks.set], useEffect: mocks.effect },
}))
vi.mock('../../desktop/bridge', () => ({ getDesktopBridge: mocks.desktop }))
vi.mock('../api/modelCatalogApi', () => ({ listWorkbenchModelCatalogModels: mocks.list }))

import { useHasTextModel as renderStatus } from './useHasTextModel'

function mount(settingsOpened = false): () => void {
  renderStatus(settingsOpened)
  return mocks.effect.mock.lastCall![0]()
}

const change = () => window.dispatchEvent(new Event('oxlyc-model-catalog-changed'))
const flush = () => new Promise<void>(resolve => setTimeout(resolve, 0))

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubGlobal('window', new EventTarget())
  mocks.desktop.mockReturnValue({})
  mocks.list.mockResolvedValue([])
})
afterEach(() => vi.unstubAllGlobals())

it('loads once on mount and on closing settings, still reacts to catalog edits while open', async () => {
  const initial = mount()
  change()
  await flush()
  expect(mocks.list).toHaveBeenCalledOnce()
  expect(mocks.list).toHaveBeenCalledWith({ kind: 'text', enabled: true })
  expect(mocks.set).toHaveBeenLastCalledWith(false)
  initial()
  const open = mount(true)
  await flush()
  expect(mocks.list).toHaveBeenCalledOnce()
  mocks.list.mockResolvedValue([{}])
  change()
  await flush()
  expect(mocks.set).toHaveBeenLastCalledWith(true)
  open()
  const closed = mount()
  await flush()
  expect(mocks.list).toHaveBeenCalledTimes(3)
  closed()
  change()
  await flush()
  expect(mocks.list).toHaveBeenCalledTimes(3)
})

it('ignores stale or unmounted results and avoids a false warning on IPC failure', async () => {
  let resolve!: (models: unknown[]) => void
  mocks.list.mockReturnValueOnce(new Promise(done => { resolve = done }))
  const dispose = mount()
  await flush()
  mocks.list.mockRejectedValueOnce(new Error('catalog offline'))
  change()
  await flush()
  resolve([])
  change()
  dispose()
  await flush()
  expect(mocks.list).toHaveBeenCalledTimes(2)
  expect(mocks.set.mock.calls).toEqual([[true]])
})

it('does not query a desktop catalog in a browser', async () => {
  mocks.desktop.mockReturnValue(undefined)
  const dispose = mount()
  await flush()
  expect(mocks.list).not.toHaveBeenCalled()
  expect(mocks.set).toHaveBeenCalledWith(true)
  dispose()
})
