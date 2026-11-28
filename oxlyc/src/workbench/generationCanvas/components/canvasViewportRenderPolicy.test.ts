import { afterEach, expect, it, vi } from 'vitest'
import { createCanvasViewportRenderPolicy } from './canvasViewportRenderPolicy'

afterEach(() => vi.useRealTimers())
it('drops media promotion immediately on zoom, including a pan-to-zoom transition', () => {
  vi.useFakeTimers()
  const attributes = new Map<string, string>()
  const stage = { getAttribute: (key: string) => attributes.get(key), setAttribute: (key: string, value: string) => attributes.set(key, value), removeAttribute: (key: string) => attributes.delete(key) } as unknown as HTMLElement
  const policy = createCanvasViewportRenderPolicy(() => stage)
  policy.update(1, 1)
  expect(attributes.get('data-viewport-panning')).toBe('true')
  policy.update(0.2, 3)
  expect(attributes.has('data-viewport-panning')).toBe(false)
  expect(attributes.has('data-viewport-moving')).toBe(true)
  policy.update(0.2, 0.2)
  expect(attributes.has('data-viewport-panning')).toBe(false)
  vi.advanceTimersByTime(200)
  expect(attributes.size).toBe(0)
  policy.update(1, 1)
  policy.clear()
  expect(attributes.size).toBe(0)
  expect(vi.getTimerCount()).toBe(0)
})
