import { afterEach, expect, it, vi } from 'vitest'
import { deferredView } from './deferredView'

afterEach(() => vi.useRealTimers())

it('shares the first read and keeps the view available for subsequent opens', async () => {
  const Component = () => null
  const load = vi.fn(async () => Component)
  const view = deferredView(load)
  expect(load).not.toHaveBeenCalled()
  const first = view.prepare()
  expect(view.prepare()).toBe(first)
  expect(await first).toBe(Component)
  expect(await view.prepare()).toBe(Component)
  expect(load).toHaveBeenCalledOnce()
  expect(Component).toBeTypeOf('function')
})

it('allows a later open to recover after a failed read exhausts automatic retries', async () => {
  vi.useFakeTimers()
  const Component = () => null
  const load = vi.fn(async () => Component).mockRejectedValue(new Error('unavailable'))
  const view = deferredView(load)
  const first = expect(view.prepare()).rejects.toThrow('unavailable')
  await vi.runAllTimersAsync()
  await first
  expect(load).toHaveBeenCalledTimes(3)
  load.mockResolvedValue(Component)
  expect(await view.prepare()).toBe(Component)
})
