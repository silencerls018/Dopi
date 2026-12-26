import { afterEach, expect, it, vi } from 'vitest'
import { startKittenLife } from './kittenLife'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

function emptyGarden(still = false) {
  vi.useFakeTimers()
  vi.spyOn(Math, 'random').mockReturnValue(.35)
  vi.stubGlobal('window', { setTimeout, clearTimeout })
  vi.stubGlobal('document', { hidden: false })
  vi.stubGlobal('cancelAnimationFrame', vi.fn())
  vi.stubGlobal('MutationObserver', class { disconnect = vi.fn() })
  const host = {
    clientWidth: 700, clientHeight: 450, querySelectorAll: () => [], querySelector: () => null,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 700, height: 450 }),
    addEventListener: vi.fn(),
  } as unknown as HTMLElement
  const cat = {
    dataset: {} as DOMStringMap, style: {}, animate: () => ({ cancel: vi.fn() }),
    addEventListener: vi.fn(), toggleAttribute: vi.fn(), removeAttribute: vi.fn(),
  }
  const root = { parentElement: {}, querySelector: () => cat } as unknown as HTMLElement
  const actor = { dataset: { kittenReady: 'true' }, matches: vi.fn(), closest: vi.fn(), querySelector: vi.fn() }
  const life = startKittenLife(root, host, actor as unknown as HTMLButtonElement, {}, still)
  return { life, actor, state: cat.dataset }
}

it('gives Ranran the opening greeting even if the kitten finds no cards or puppy', async () => {
  const { life, actor, state } = emptyGarden()
  await vi.advanceTimersByTimeAsync(3400)
  expect(state.scene).toBe('yarn')
  expect(actor.querySelector).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(15000)
  expect(actor.querySelector).toHaveBeenCalledWith('[data-cat-cradle]')
  life.destroy()
})

it('plays all seven solo scenes on an empty board before repeating, with no new timer', async () => {
  const { life, state } = emptyGarden()
  const scenes = new Map<string, string[]>()
  for (let i = 0; i < 65; i++) {
    await vi.advanceTimersToNextTimerAsync()
    expect(vi.getTimerCount()).toBe(1)
    const scene = state.scene!
    // A trip of less than nine pixels keeps the old pose until landing.
    if (state.trick === 'land' && !scenes.has(scene)) scenes.set(scene, [])
    if (state.trick) scenes.get(scene)?.push(state.trick)
    if (state.trick === 'swat') expect(life.romp(vi.fn(), true)).toBeUndefined()
    if (scenes.size === 7 && scenes.get('dream')?.length === 5) break
  }
  expect(scenes.size).toBe(7)
  expect(scenes.get('ambush')).toEqual(['land', 'peek', 'leap', 'land', 'swat', 'leap', 'knead'])
  expect(scenes.get('glow')).toEqual(['land', 'fish', 'swat', 'knead'])
  expect(scenes.get('dream')).toEqual(['land', 'sleep', 'startle', 'peek', 'sleep'])
  life.scene('moving')
  expect(vi.getTimerCount()).toBe(0)
  life.destroy()
})

it('keeps a still kitten on an empty board when motion is reduced', async () => {
  const { life, state } = emptyGarden(true)
  await vi.advanceTimersByTimeAsync(120000)
  expect(state).toMatchObject({ scene: 'sleep', pose: 'cuddle' })
  expect(state.trick).toBeUndefined()
  expect(vi.getTimerCount()).toBe(0)
  life.destroy()
})
