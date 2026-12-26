import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { measureGarden } from './petStage'
import type { Duet } from './puppyBond'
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

// Let strides finish on a test clock. Keep the real routes and scheduler
// but prevent the partner from initiating another game during assertions.
function garden(still = false, isBlocked?: () => boolean) {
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
  const ball = { style: {}, animate: vi.fn(() => ({ cancel: vi.fn() })) } as unknown as HTMLElement
  const frames: PuppyFrame[] = []
  const life = startPuppyLife({ host, button, ball, memory: {}, owner: () => friend,
    show: frame => frames.push(frame), still, isBlocked })
  return { life, frames, friend, ball }
}

function reunion() {
  vi.mocked(Math.random).mockReturnValue(.45) // The greeting branch of Summon.
  const { life, frames, friend } = garden()
  const turn = {
    active: true, act: vi.fn<Duet['act']>(), react: vi.fn<Duet['react']>(), done: vi.fn(),
    pursue(path, arrived) {
      friend.feet = path.at(-1) ?? friend.feet
      arrived()
    },
  } satisfies Duet
  friend.invite.mockReturnValue(turn)
  return { life, frames, friend, turn }
}

// Observe actual phase changes, independent of the artist's timing.
function advanceUntil(ready: () => boolean) {
  for (let i = 0; i < 30 && !ready(); i++) vi.advanceTimersToNextTimer()
  expect(ready()).toBe(true)
}

it('joins a fresh result on the shared beat and lets a pat cancel the dance', () => {
  const { life, frames, friend } = garden()
  const spot = { rect: friend.field.nodes[0], anchor: { x: 393, y: 369 } }
  expect(life.celebrate(spot)).toBeUndefined()
  expect(frames.at(-1)?.tethered).toBe(true)
  life.action('release')
  const turn = life.celebrate(spot)!
  expect(turn.approaching).toBe(true)
  advanceUntil(() => !turn.approaching)
  turn.beat('jump')
  expect(frames.at(-1)).toMatchObject({ game: 'dance', pose: 'jump', tethered: false })
  life.action('pat')
  turn.beat('bow')
  turn.done()
  expect(frames.at(-1)?.game).toBe('pat')
  life.destroy()
})

it('keeps cage, work and reduced motion ahead of celebrating', () => {
  const { life, frames, friend } = garden()
  const spot = { rect: friend.field.nodes[0], anchor: { x: 393, y: 369 } }
  life.syncCage(true)
  expect(life.celebrate(spot)).toBeUndefined()
  expect(frames.at(-1)?.caged).toBe(true)
  life.action('release')
  friend.busy = true
  expect(life.celebrate(spot)).toBeUndefined()
  friend.busy = false
  const turn = life.celebrate(spot)!
  life.interrupt()
  turn.beat('jump')
  expect(frames.at(-1)?.game).toBe('rest')
  life.destroy()
  const quiet = garden(true)
  quiet.life.action('release')
  expect(quiet.life.celebrate(spot)).toBeUndefined()
  quiet.life.destroy()
})

it('waits for Xiaobai to arrive, then plays matching gestures without repeating the previous one', () => {
  const { life, turn, frames } = reunion()
  const visits: string[] = []
  for (let i = 0; i < 7; i++) {
    turn.react.mockClear()
    expect(life.summon()).toBe(true)
    if (!i) {
      advanceUntil(() => frames.at(-1)?.pose === 'run')
      expect(turn.react).not.toHaveBeenCalled()
    }
    advanceUntil(() => turn.react.mock.calls.length > 0)
    const [, left, beat] = turn.react.mock.calls[0]
    expect(frames.at(-1)).toMatchObject({ game: 'greet', pose: beat, left: !left })
    expect(beat).not.toBe(visits.at(-1))
    visits.push(beat)
    advanceUntil(() => turn.done.mock.calls.length === i + 1)
  }
  expect(visits[0]).toBe('stroke')
  expect(new Set(visits)).toEqual(new Set(['stroke', 'five', 'boop']))
  life.destroy()
  expect(vi.getTimerCount()).toBe(0)
})

it('does not reach into empty space if Ranran moves during the approach', () => {
  const { life, turn, frames, friend } = reunion()
  expect(life.summon()).toBe(true)
  advanceUntil(() => frames.at(-1)?.pose === 'run')
  friend.feet = { ...friend.feet, y: friend.feet.y - 15 }
  advanceUntil(() => turn.done.mock.calls.length > 0)
  expect(turn.react).not.toHaveBeenCalled()
  expect(frames.some(frame => ['stroke', 'five', 'boop'].includes(frame.pose))).toBe(false)
  life.destroy()
})

it('waits for Ranran to finish her own stride even when Xiaobai has arrived first', () => {
  const { life, turn, frames, friend } = reunion()
  const pursue = vi.fn<Duet['pursue']>()
  turn.pursue = pursue
  friend.available = true
  life.action('release')
  advanceUntil(() => frames.at(-1)?.game === 'follow' && frames.at(-1)?.pose === 'sit')
  vi.advanceTimersByTime(10000)
  expect(turn.react).not.toHaveBeenCalled()
  expect(turn.done).not.toHaveBeenCalled()
  const [path, arrived] = pursue.mock.calls[0]
  friend.feet = path.at(-1)!
  arrived()
  advanceUntil(() => frames.at(-1)?.pose === 'stroke')
  expect(turn.react).toHaveBeenCalledTimes(1)
  life.destroy()
})

it.each(['home', 'work', 'hidden'])('cancels both sides of a stroke on %s', reason => {
  const { life, turn, frames, friend } = reunion()
  expect(life.summon()).toBe(true)
  advanceUntil(() => frames.at(-1)?.pose === 'stroke')
  const cutoff = frames.length
  turn.act.mockClear()
  turn.react.mockClear()
  if (reason === 'home') life.action('home')
  else if (reason === 'hidden') life.scene('hidden')
  else {
    friend.busy = true
    life.interrupt()
  }
  vi.advanceTimersByTime(10000)
  expect(turn.done).toHaveBeenCalledTimes(1)
  expect(turn.act).not.toHaveBeenCalled()
  expect(turn.react).not.toHaveBeenCalled()
  expect(frames.length).toBeGreaterThan(cutoff)
  expect(frames.slice(cutoff).some(frame => frame.game === 'greet')).toBe(false)
  if (reason === 'home') expect(frames.at(-1)?.tethered).toBe(true)
  life.destroy()
  expect(vi.getTimerCount()).toBe(0)
})

it('rests at the post, then plays a rotating set of games after a single release', () => {
  const { life, frames } = garden()
  vi.advanceTimersByTime(80000)
  expect(frames.every(frame => frame.tethered)).toBe(true)
  expect(frames.map(frame => frame.pose)).toEqual(expect.arrayContaining(['sleep', 'lie', 'eat']))
  expect(frames.map(frame => frame.game)).toEqual(expect.arrayContaining(['sneeze', 'dream']))
  frames.length = 0
  life.action('release')
  vi.advanceTimersByTime(180000)
  expect(frames.every(frame => !frame.tethered && !frame.caged)).toBe(true)
  expect(frames.map(frame => frame.game)).toEqual(expect.arrayContaining(['zoom', 'roam', 'roll', 'feed', 'trick', 'bounce', 'sneeze', 'dream']))
  expect(frames.map(frame => frame.pose)).toEqual(expect.arrayContaining(['sniff', 'bite', 'mark', 'shake', 'run']))
  life.scene('hidden')
  expect(vi.getTimerCount()).toBe(0)
  life.scene('ready')
  expect(frames.at(-1)?.tethered).toBe(false)
  life.destroy()
  expect(vi.getTimerCount()).toBe(0)
})

it('reserves meal and nap times, then stops the little ball on a work interruption', () => {
  const { life, frames, friend, ball } = garden()
  for (const pose of ['eat', 'sleep']) {
    advanceUntil(() => frames.at(-1)?.pose === pose && frames.at(-1)?.game === 'rest')
    expect(life.romp(vi.fn(), true)).toBeUndefined()
  }
  life.action('release')
  for (let i = 0; i < 120 && ball.hidden; i++) vi.advanceTimersToNextTimer()
  expect(frames.at(-1)).toMatchObject({ game: 'bounce', pose: 'pat' })
  expect(ball.hidden).toBe(false)
  expect(ball.animate).toHaveBeenCalledOnce()
  expect(life.romp(vi.fn(), true)).toBeUndefined()
  friend.busy = true
  life.interrupt()
  expect(ball.hidden).toBe(true)
  vi.advanceTimersByTime(60000)
  expect(ball.animate).toHaveBeenCalledOnce()
  expect(frames.at(-1)?.game).toBe('rest')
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

it.each([
  { game: 'nose', poses: ['sniff', 'lick', 'pat'], tricks: ['peek', 'purr'] },
  { game: 'pounce', poses: ['bow', 'jump', 'roll', 'sit'], tricks: ['swat', 'startle', 'knead'] },
  { game: 'nap', poses: ['lie', 'sleep'], tricks: ['land', 'sleep'] },
  { game: 'yarn', poses: ['sniff', 'bow', 'pat', 'lie'], tricks: ['yarn', 'knead'] },
  { game: 'butterfly', poses: ['sit', 'jump', 'bow', 'jump', 'sit', 'shake', 'pat'], tricks: ['butterfly', 'startle', 'purr'] },
] as const)('waits for the kitten before playing $game without moving the post', ({ game, poses, tricks }) => {
  const { life, frames } = garden()
  const { west, home } = frames.at(-1)!
  const cancel = vi.fn()
  expect(life.meetKitten(game, !west, cancel)).toBeUndefined()
  const visit = life.meetKitten(game, west, cancel)!
  expect(visit.feet).toEqual(home)
  expect(life.meetKitten('nose', west, cancel)).toBeUndefined()
  const start = frames.length
  vi.advanceTimersByTime(5000)
  expect(frames).toHaveLength(start)
  const cue = vi.fn()
  const ms = visit.arrive(cue)
  expect(visit.arrive(cue)).toBe(0)
  vi.advanceTimersByTime(ms)
  expect(cue.mock.calls.map(([, trick]) => trick)).toEqual(tricks)
  expect(frames.slice(start).map(frame => frame.pose)).toEqual(poses)
  expect(frames.slice(start).every(frame => frame.game === 'kitten' && frame.left === west && frame.tethered)).toBe(true)
  visit.done()
  expect(frames.at(-1)).toMatchObject({ game: 'rest', home, tethered: true })
  expect(cancel).not.toHaveBeenCalled()
  life.destroy()
  expect(vi.getTimerCount()).toBe(0)
})

it.each(['work', 'hidden', 'moving', 'cage', 'pat', 'destroy'] as const)('cancels a kitten visit on %s', reason => {
  const { life, frames, friend } = garden()
  const cancel = vi.fn()
  const visit = life.meetKitten('pounce', frames.at(-1)!.west, cancel)!
  const cue = vi.fn()
  visit.arrive(cue)
  const start = frames.length
  if (reason === 'work') { friend.busy = true; life.interrupt() }
  else if (reason === 'cage') life.syncCage(true)
  else if (reason === 'pat') life.action('pat')
  else if (reason === 'destroy') life.destroy()
  else life.scene(reason)
  visit.done()
  vi.advanceTimersByTime(15000)
  expect(frames.slice(start).every(frame => frame.game !== 'kitten')).toBe(true)
  expect(cancel).toHaveBeenCalledTimes(1)
  expect(cue).toHaveBeenCalledTimes(1)
  life.destroy()
  expect(vi.getTimerCount()).toBe(0)
})

it('expires abandoned approaches and play, ignoring stale kitten events', () => {
  const { life, frames } = garden()
  const { west } = frames.at(-1)!
  const cancel = vi.fn()
  const late = life.meetKitten('nose', west, cancel)!
  vi.advanceTimersByTime(10000)
  expect(cancel).toHaveBeenCalledTimes(1)
  const visit = life.meetKitten('nap', west, cancel)!
  late.arrive()
  late.done()
  expect(frames.at(-1)).toMatchObject({ game: 'kitten', pose: 'sit' })
  visit.arrive()
  vi.advanceTimersByTime(12000)
  expect(cancel).toHaveBeenCalledTimes(2)
  expect(frames.at(-1)?.game).toBe('rest')
  life.destroy()
})

it('keeps the leash off and gives Ranran priority over the kitten', () => {
  const { life, frames } = reunion()
  const cancel = vi.fn()
  life.action('release')
  expect(life.meetKitten('nose', false, cancel)).toBeUndefined()
  advanceUntil(() => frames.at(-1)?.game === 'rest')
  const visit = life.meetKitten('nose', !frames.at(-1)!.west, cancel)!
  visit.arrive()
  expect(frames.at(-1)).toMatchObject({ game: 'kitten', pose: 'sniff', tethered: false })
  expect(life.summon()).toBe(true)
  expect(cancel).toHaveBeenCalledTimes(1)
  visit.done()
  expect(life.meetKitten('nose', false, cancel)).toBeUndefined()
  advanceUntil(() => frames.at(-1)?.pose === 'stroke')
  life.destroy()
})

it('declines kitten visits with reduced motion, a closed cage or a busy canvas', () => {
  const quiet = garden(true)
  expect(quiet.life.meetKitten('nap', quiet.frames.at(-1)!.west, vi.fn())).toBeUndefined()
  quiet.life.destroy()
  let blocked = true
  const { life, frames, friend } = garden(false, () => blocked)
  const { west } = frames.at(-1)!
  expect(life.meetKitten('nap', west, vi.fn())).toBeUndefined()
  blocked = false
  friend.busy = true
  expect(life.meetKitten('nap', west, vi.fn())).toBeUndefined()
  friend.busy = false
  life.syncCage(true)
  expect(life.meetKitten('nap', west, vi.fn())).toBeUndefined()
  expect(frames.at(-1)?.caged).toBe(true)
  life.destroy()
})
