import { describe, expect, it } from 'vitest'
import { createPlaySessions } from './petPlaySession'

describe('a single play interest over many turns', () => {
  it.each([0, .3, .435, .64, .82, .997])('does not reroll at a short action boundary (%s)', roll => {
    let now = 2415
    const play = createPlaySessions(() => roll, () => now)
    const first = play.choose(true)
    expect(first.until - now).toBeGreaterThanOrEqual(300000)
    expect(first.until - now + 45000).toBeLessThanOrEqual(600000)
    for (; now < first.until; now += 3300) {
      expect(play.check()).toBe(first)
      expect(play.choose(false)).toBe(first)
    }
    expect(play.check()).toBeUndefined()
    expect(play.choose(true).name).not.toBe(first.name)
  })
  it('pauses the deadline offscreen without reselecting or deducting hidden time twice', () => {
    let now = 0
    const play = createPlaySessions(() => 0, () => now)
    const first = play.choose(true)
    expect(first.type).toBe('nibble')
    now = 20000
    play.pause()
    now = 90000
    play.pause()
    now = 920000
    play.resume()
    play.resume()
    expect(first.until).toBe(1200000)
    now = 1199999
    expect(play.check()).toBe(first)
    now++
    expect(play.check()).toBeUndefined()
  })
  it('keeps the same toy after a catch, accepts a deliberate interruption and never bites an empty board', () => {
    let now = 0
    const play = createPlaySessions(() => 0, () => now)
    const session = play.choose(false)
    expect(session.type).toBe('toy')
    now += 60000
    expect(play.choose(true)).toBe(session)
    play.end()
    expect(play.active).toBe(false)
    expect(play.choose(false).type).toBe('game')
  })
})
