import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { measureGarden } from './petStage'
import { startPuppyLife, type PuppyFrame } from './puppyLife'
import { readPuppyCaged, setPuppyCaged } from './petPreference'

beforeEach(() => {
  vi.useFakeTimers()
  vi.spyOn(Math, 'random').mockReturnValue(.22)
  const values = new Map<string, string>()
  vi.stubGlobal('window', { setTimeout, clearTimeout, localStorage: {
    getItem: (name: string) => values.get(name) ?? null,
    setItem: (name: string, value: string) => values.set(name, value),
  } })
  vi.stubGlobal('document', { activeElement: null, querySelector: () => null })
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

// Let strides finish on a test clock. Use the real routes and autonomous
// scheduler, with no menu input and no partner to initiate a social game.
function garden() {
  const node = Object.freeze({
    dataset: Object.freeze({ nodeId: 'idle', status: 'success' }), isConnected: true,
    closest: () => null, matches: (selector: string) => selector === '.generation-canvas-v2-node[data-node-id]',
    getBoundingClientRect: () => ({ left: 140, right: 340, top: 200, bottom: 440, width: 200, height: 240 }),
  })
  const host = {
    clientWidth: 1040, clientHeight: 690, closest: () => null,
    getBoundingClientRect: () => ({ left: 0, top: 0, right: 1040, bottom: 690, width: 1040, height: 690 }),
    querySelectorAll: () => [node], querySelector: () => null,
  } as unknown as HTMLElement
  const field = measureGarden(host)
  const friend = { field, feet: field.home!, available: false, busy: false, invite: vi.fn() }
  const button = {
    style: {},
    animate() {
      const timer = setTimeout(() => animation.onfinish?.(), 250)
      const animation = { onfinish: undefined as (() => void) | undefined, cancel: () => clearTimeout(timer) }
      return animation
    },
  } as unknown as HTMLButtonElement
  const frames: PuppyFrame[] = []
  const life = startPuppyLife({ host, button, ball: {} as HTMLElement, memory: {}, owner: () => friend,
    show: frame => frames.push(frame), still: false })
  return { life, frames, friend }
}

it('rests at the post, then plays a rotating set of games after a single release', () => {
  const { life, frames } = garden()
  vi.advanceTimersByTime(80000)
  expect(frames.every(frame => frame.tethered)).toBe(true)
  expect(frames.map(frame => frame.pose)).toEqual(expect.arrayContaining(['sleep', 'lie', 'eat']))
  frames.length = 0
  life.action('release')
  vi.advanceTimersByTime(180000)
  expect(frames.every(frame => !frame.tethered && !frame.caged)).toBe(true)
  expect(frames.map(frame => frame.game)).toEqual(expect.arrayContaining(['zoom', 'roam', 'roll', 'feed', 'trick']))
  expect(frames.map(frame => frame.pose)).toEqual(expect.arrayContaining(['sniff', 'bite', 'mark', 'shake', 'run']))
  life.scene('hidden')
  expect(vi.getTimerCount()).toBe(0)
  life.scene('ready')
  expect(frames.at(-1)?.tethered).toBe(false)
  life.destroy()
  expect(vi.getTimerCount()).toBe(0)
})

it('cannot start a game while locked or working, even after waiting or switching canvas', () => {
  setPuppyCaged(true)
  const { life, frames, friend } = garden()
  vi.advanceTimersByTime(300000)
  life.scene('hidden')
  life.scene('ready')
  expect(life.summon()).toBe(false)
  expect(frames.every(frame => frame.caged)).toBe(true)
  expect(readPuppyCaged()).toBe(true)
  life.action('release')
  expect(readPuppyCaged()).toBe(false)
  friend.busy = true
  expect(life.summon()).toBe(false)
  expect(friend.invite).not.toHaveBeenCalled()
  life.destroy()
  expect(vi.getTimerCount()).toBe(0)
})
