import { afterEach, expect, it, vi } from 'vitest'
import { useDramaExecutionSources } from './useDramaExecutionSources'

type Effect = () => void | (() => void)

const fixture = vi.hoisted(() => ({
  effects: [] as Effect[],
  listExecutionApis: vi.fn(async () => []),
  usage: vi.fn(async () => []),
}))

vi.mock('react', () => ({
  useEffect: (effect: Effect) => { fixture.effects.push(effect) },
  useState: (initial: unknown) => [initial, vi.fn()],
}))
vi.mock('./dramaPopup', () => ({ useDramaDocument: () => ({ defaultView: null }) }))
vi.mock('../../desktop/bridge', () => ({
  getDesktopBridge: () => ({
    dramaAssets: { listExecutionApis: fixture.listExecutionApis },
    nativeCanvas: { usage: fixture.usage },
  }),
}))

afterEach(() => { vi.unstubAllGlobals() })

it('reads execution sources while a reloading asset library document has no window', () => {
  const workbench = new EventTarget()
  vi.stubGlobal('window', workbench)

  useDramaExecutionSources('project', 0)
  const cleanups = fixture.effects.map(effect => effect())
  expect(fixture.listExecutionApis).toHaveBeenCalledExactlyOnceWith('project')
  expect(fixture.usage).toHaveBeenCalledTimes(1)

  workbench.dispatchEvent(new Event('oxlyc-model-catalog-changed'))
  expect(fixture.listExecutionApis).toHaveBeenCalledTimes(2)

  for (const cleanup of cleanups) cleanup?.()
  workbench.dispatchEvent(new Event('oxlyc-model-catalog-changed'))
  expect(fixture.listExecutionApis).toHaveBeenCalledTimes(2)
})
