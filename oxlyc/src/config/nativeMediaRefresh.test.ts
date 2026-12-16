import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  status: vi.fn(), vendors: vi.fn(), notify: vi.fn(),
}))
vi.mock('../desktop/bridge', () => ({ getDesktopBridge: () => ({ nativeMedia: { status: mocks.status } }) }))
vi.mock('../workbench/api/modelCatalogApi', () => ({ listWorkbenchModelCatalogVendors: mocks.vendors }))
vi.mock('./modelCatalogCache', () => ({ notifyNativeMediaRefresh: mocks.notify }))

const menu = { provider: 'doubao', capabilities: [{ kind: 'video', models: [{ name: 'Seedance 2.0 Mini' }] }] }
let focused = true
const cleanups: Array<(() => void) | undefined> = []
beforeEach(() => {
  vi.resetModules()
  vi.useFakeTimers()
  focused = true
  vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible', hasFocus: () => focused }))
  vi.stubGlobal('window', Object.assign(new EventTarget(), { setTimeout, clearTimeout }))
  mocks.vendors.mockReset().mockResolvedValue([{ key: 'doubao-native-video', enabled: true }])
  mocks.status.mockReset().mockResolvedValue(menu)
  mocks.notify.mockReset()
})
afterEach(() => {
  for (const stop of cleanups.splice(0)) stop?.()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('shares checks, keeps the last good list through failed reads, and slows down when the picker closes', async () => {
  const { watchMediaModelCatalog, watchMediaModelPicker } = await import('./nativeMediaRefresh')
  const listener = vi.fn()
  cleanups.push(watchMediaModelCatalog(listener))
  await vi.advanceTimersByTimeAsync(0)
  expect(mocks.status).toHaveBeenCalledTimes(1)
  expect(mocks.notify).not.toHaveBeenCalled()
  mocks.status.mockResolvedValueOnce({ menuUnavailable: true, capabilities: [] }).mockRejectedValueOnce(new Error('offline'))
  cleanups.push(watchMediaModelPicker(), watchMediaModelPicker())
  await vi.advanceTimersByTimeAsync(1999)
  expect(mocks.status).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(30_001)
  expect(mocks.status).toHaveBeenCalledTimes(3)
  expect(listener).toHaveBeenCalledTimes(1)
  expect(mocks.notify).not.toHaveBeenCalled()
  mocks.status.mockResolvedValue({ ...menu, capabilities: [{ kind: 'video', models: [] }] })
  await vi.advanceTimersByTimeAsync(30_000)
  expect(mocks.notify).toHaveBeenCalledTimes(1)
  cleanups.pop()?.()
  cleanups.pop()?.()
  await vi.advanceTimersByTimeAsync(119_999)
  expect(mocks.status).toHaveBeenCalledTimes(4)
  await vi.advanceTimersByTimeAsync(1)
  expect(mocks.status).toHaveBeenCalledTimes(5)
  expect(mocks.notify).toHaveBeenCalledTimes(1)
})

it('suspends while unfocused, skips disabled accounts and resumes even if the saved vendor is unavailable', async () => {
  const { watchMediaModelCatalog } = await import('./nativeMediaRefresh')
  mocks.vendors.mockResolvedValueOnce([{ key: 'doubao-native-video', enabled: false }, { key: 'other', enabled: true }])
  cleanups.push(watchMediaModelCatalog())
  await vi.advanceTimersByTimeAsync(0)
  expect(mocks.status).not.toHaveBeenCalled()
  focused = false
  window.dispatchEvent(new Event('blur'))
  await vi.advanceTimersByTimeAsync(300_000)
  expect(mocks.vendors).toHaveBeenCalledTimes(1)
  focused = true
  mocks.vendors.mockResolvedValue([{ key: 'doubao-native-image', enabled: true, meta: { nativeMedia: { available: false } } }])
  mocks.status.mockResolvedValueOnce({ ...menu, catalogChanged: true })
  window.dispatchEvent(new Event('focus'))
  document.dispatchEvent(new Event('visibilitychange'))
  await vi.advanceTimersByTimeAsync(0)
  expect(mocks.status).toHaveBeenCalledExactlyOnceWith('doubao')
  expect(mocks.notify).toHaveBeenCalledTimes(1)
  cleanups.pop()?.()
  window.dispatchEvent(new Event('focus'))
  await vi.advanceTimersByTimeAsync(300_000)
  expect(mocks.vendors).toHaveBeenCalledTimes(2)
})

it('does not start a second probe on focus or menu open while one is in flight', async () => {
  const { watchMediaModelCatalog, watchMediaModelPicker } = await import('./nativeMediaRefresh')
  let resolve!: (value: typeof menu) => void
  mocks.status.mockReturnValueOnce(new Promise(done => { resolve = done }))
  cleanups.push(watchMediaModelCatalog())
  await vi.advanceTimersByTimeAsync(0)
  cleanups.push(watchMediaModelPicker())
  window.dispatchEvent(new Event('focus'))
  await vi.advanceTimersByTimeAsync(200_000)
  expect(mocks.status).toHaveBeenCalledTimes(1)
  resolve(menu)
  await vi.advanceTimersByTimeAsync(30_000)
  expect(mocks.status).toHaveBeenCalledTimes(2)
})
