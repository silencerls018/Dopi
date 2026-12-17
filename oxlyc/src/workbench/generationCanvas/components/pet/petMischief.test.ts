import { afterEach, describe, expect, it, vi } from 'vitest'
import { petMischief, trickRotation, type Toss, type Trick } from './petMischief'
import type { Garden } from './petStage'

describe('idle trick scheduling', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('requires 90 quiet seconds, respects focus, and cycles all five toys one at a time', () => {
    vi.useFakeTimers()
    let focused = true
    const doc = Object.assign(new EventTarget(), { hasFocus: () => focused, querySelector: () => null })
    const win = new EventTarget()
    vi.stubGlobal('document', doc)
    vi.stubGlobal('window', win)
    const host = { closest: () => null, querySelector: () => null, querySelectorAll: () => [] } as unknown as HTMLElement
    const controller = new AbortController()
    const onToy = vi.fn<(toy: Toss | undefined) => void>()
    const idle = petMischief(host, controller.signal, () => idle.clear(), onToy, host)
    const plan = () => idle.plan({ width: 900, height: 600, nodes: [] } as unknown as Garden, { x: 820, y: 450 })
    vi.advanceTimersByTime(89999)
    expect(plan()).toBeUndefined()
    doc.dispatchEvent(new Event('wheel'))
    vi.advanceTimersByTime(89999)
    expect(plan()).toBeUndefined()
    focused = false
    vi.advanceTimersByTime(200000)
    expect(plan()).toBeUndefined()
    focused = true
    win.dispatchEvent(new Event('focus'))
    const toys = new Set()
    for (const [target, input] of [[doc, 'pointermove'], [doc, 'wheel'], [win, 'keydown'],
      [doc, 'pointerdown'], [doc, 'dragenter'], [doc, 'click'], [win, 'keyup']] as const) {
      vi.advanceTimersByTime(89999)
      expect(plan()).toBeUndefined()
      vi.advanceTimersByTime(1)
      const turn = plan()!
      expect(turn.trick).toBe('toss')
      turn.impact()
      const toy = onToy.mock.lastCall![0]!
      toys.add(toy.item)
      idle.clear()
      expect(idle.active).toBe(false)
      expect(idle.canSnack).toBe(true)
      win.dispatchEvent(new Event('blur'))
      doc.dispatchEvent(new Event('visibilitychange'))
      win.dispatchEvent(new Event('focus'))
      vi.advanceTimersByTime(3_600_000)
      expect(plan()).toBeUndefined()
      expect(onToy).toHaveBeenLastCalledWith(toy)
      const action = new Event(input, { cancelable: true })
      target.dispatchEvent(action)
      expect(action.defaultPrevented).toBe(false)
      expect(onToy).toHaveBeenLastCalledWith(undefined)
    }
    expect(toys.size).toBe(5)
    controller.abort()
  })

  it('starts with equal odds of a bite or another trick and counts only actual impacts', () => {
    const rotation = trickRotation()
    const counts = { toss: 0, nibble: 0, kick: 0, push: 0 }
    for (let i = 0; i < 1200; i++) counts[rotation.pick(true, (i + .5) / 1200)]++
    expect(counts).toEqual({ toss: 200, nibble: 600, kick: 200, push: 200 })
  })

  it('alternates three bites with three different tricks in each six-turn cycle', () => {
    const rotation = trickRotation()
    let previous: Trick | undefined
    for (const roll of [0, .249, .25, .499, .5, .749, .75, .999]) {
      const cycle: Trick[] = []
      for (let i = 0; i < 6; i++) {
        const trick = rotation.pick(true, roll)
        expect(trick).not.toBe(previous)
        if (previous === 'kick' || previous === 'push') expect(['kick', 'push']).not.toContain(trick)
        rotation.commit(trick)
        cycle.push(trick)
        previous = trick
      }
      expect(cycle.sort()).toEqual(['kick', 'nibble', 'nibble', 'nibble', 'push', 'toss'])
    }
  })

  it('only tosses toys without a safe card, then resumes card tricks', () => {
    const rotation = trickRotation()
    for (const roll of [0, .4, .8, .999]) {
      const trick = rotation.pick(false, roll)
      expect(trick).toBe('toss')
      rotation.commit(trick)
    }
    expect(rotation.pick(true, 0)).not.toBe('toss')
  })
})
