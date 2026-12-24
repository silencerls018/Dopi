import { describe, expect, it, vi } from 'vitest'
import { currentStride, gaitFrame, isPetTravelling, legJoints, planGait, startTravel } from './petGait'
import { PET_SIZE } from './petStage'

const px = PET_SIZE / 308

describe('pet gait', () => {
  it.each([
    { distance: 30, duration: 480, run: false },
    { distance: 144, duration: 2304, run: false },
    { distance: 100, duration: 440, run: true },
    { distance: 196, duration: 862.4, run: true },
  ])('plants the supporting foot on a $distance px trip in either direction', ({ distance, duration, run }) => {
    const gait = planGait(distance, duration, run)
    expect(Number.isInteger(gait.steps)).toBe(true)
    expect(gait.steps).toBeGreaterThanOrEqual(2)
    expect(gait.length).toBeLessThanOrEqual(run ? 162 : 91)
    // The foot's local shift must cancel real screen travel. Comparing
    // against the planned step length alone would miss a clipped stride.
    for (const direction of [-1, 1]) {
      for (let i = 0; i <= gait.steps; i++) {
        for (const offset of [-.2, 0, .2]) {
          const progress = (i + offset) / gait.steps
          if (progress < 0 || progress > 1) continue
          const foot = gaitFrame(gait, progress)[i % 2 ? 'far' : 'near']
          expect(foot.y).toBeCloseTo(0)
          expect(foot.angle).toBeCloseTo(0)
          const worldX = direction * (distance * progress + foot.x * px)
          expect(worldX).toBeCloseTo(direction * distance * i / gait.steps, 6)
        }
      }
    }
  })

  it('lifts and passes the planted leg, then swaps the legs and reverses the arms', () => {
    const walk = planGait(144, 2304, false)
    const step = (n: number) => gaitFrame(walk, n / walk.steps)
    const before = step(.75), after = step(1.25), opposite = step(1.75)
    expect(before.near.x).toBeLessThan(before.far.x)
    expect(after.near.x).toBeGreaterThan(after.far.x)
    expect(before.near.y).toBeLessThan(0)
    expect(after.near.y).toBeLessThan(0)
    expect(before.near.angle * after.near.angle).toBeLessThan(0)
    expect(before.far.y).toBe(0)
    expect(after.far.y).toBe(0)
    expect(opposite.near).toEqual(before.far)
    expect(opposite.far).toEqual(before.near)
    expect(before.arm * opposite.arm).toBeLessThan(0)
    expect(opposite.arm).toBeCloseTo(-before.arm)
  })

  it('keeps ground contact when walking but allows a flight phase when running', () => {
    const walk = planGait(144, 2304, false), run = planGait(196, 862.4, true)
    for (let i = 0; i <= 100; i++) {
      const { near, far } = gaitFrame(walk, i / 100)
      expect(Math.max(near.y, far.y)).toBeCloseTo(0)
    }
    const flight = gaitFrame(run, 1.5 / run.steps)
    expect(flight.near.y).toBeLessThan(0)
    expect(flight.far.y).toBeLessThan(0)
    expect(flight.rise).toBeGreaterThan(gaitFrame(walk, 1.5 / walk.steps).rise)
  })

  it('matches the stride at the same distance along walks of different lengths and durations', () => {
    const short = planGait(144, 2304, false)
    const slow = planGait(288, 6000, false)
    expect(slow.steps).toBe(2 * short.steps)
    for (const distance of [18, 36, 54, 72]) {
      expect(gaitFrame(short, distance / 144)).toEqual(gaitFrame(slow, distance / 288))
    }
  })

  it('starts and finishes at rest, including odd steps, tiny trips and clock overshoot', () => {
    for (const gait of [planGait(0, 0, false), planGait(2, 480, false),
      planGait(120, 1920, false), planGait(196, 862.4, true)]) {
      for (const progress of [-.01, 0, 1, 1.01]) {
        const { near, far, rise, arm, lean } = gaitFrame(gait, progress)
        for (const n of [...Object.values(near), ...Object.values(far), rise, arm, lean]) expect(n).toBeCloseTo(0)
      }
    }
  })

  it('limits both cadence and leg extension on an emergency dash', () => {
    const dash = planGait(1600, 1000, true)
    expect(dash.steps).toBeGreaterThan(0)
    expect(dash.steps).toBeLessThan(10)
    expect(dash.length).toBeLessThanOrEqual(162)
  })

  it.each([false, true])('eases ankle speed and rotation through toe-off and landing (running=%s)', run => {
    const gait = planGait(run ? 196 : 144, run ? 862.4 : 2304, run)
    const sample = (step: number) => gaitFrame(gait, step / gait.steps).near
    const support = run ? .29 : .5
    const delta = .00001
    for (const transition of [2 - support, 2 + support]) {
      const before = sample(transition - delta), after = sample(transition + delta)
      expect(Math.abs((after.x - before.x) / (2 * delta) + gait.length)).toBeLessThan(.05)
      expect(Math.abs(after.y - before.y)).toBeLessThan(1e-6)
      expect(Math.abs(after.angle - before.angle)).toBeLessThan(1e-8)
    }
  })

  it.each([224, 225, 234])('never folds the knee behind the ankle for hip height %s', hip => {
    const gaits = [planGait(144, 2304, false), planGait(196, 862.4, true), planGait(1600, 1000, true)]
    for (const gait of gaits) {
      let clearance = Infinity
      for (let i = 0; i <= 240; i++) {
        const stride = gaitFrame(gait, i / 240)
        for (const rear of [true, false]) {
          const leg = legJoints(stride, hip, rear)
          clearance = Math.min(clearance, leg.kneeY - leg.hipY, leg.y - leg.kneeY)
        }
      }
      expect(clearance).toBeGreaterThan(8)
    }
  })
})

describe('pet travel clock', () => {
  it('tracks the wire endpoint only while the actor is travelling', () => {
    const trip = { playState: 'running' }
    const actor = { animate: () => trip } as unknown as HTMLElement
    expect(isPetTravelling(actor)).toBe(false)
    startTravel(actor, [{ x: 0, y: 0 }, { x: 100, y: 40 }], 108, 950, true)
    expect(isPetTravelling(actor)).toBe(true)
    trip.playState = 'finished'
    expect(isPetTravelling(actor)).toBe(false)
  })

  it.each([0, 72, -72])('keeps the shoe planted on a sloping path with %s px horizontal travel', dx => {
    const clock = { progress: 0 }
    const actor = { animate: () => ({ effect: { getComputedTiming: () => clock } }) } as unknown as HTMLElement
    startTravel(actor, [{ x: 0, y: 0 }, { x: dx, y: Math.sqrt(120 ** 2 - dx ** 2) }], 120, 1920, false)
    for (let i = 0; i <= 100; i++) {
      clock.progress = i / 100
      const { near, far } = currentStride(actor)!
      const support = Math.round(5 * clock.progress)
      const planted = support % 2 ? far : near
      expect(Math.abs(dx) * clock.progress + planted.x * px).toBeCloseTo(Math.abs(dx) * support / 5)
      for (const shoe of [near, far]) {
        const lowerEdge = (shoe.angle > 0 ? 36 : 19) * Math.abs(Math.sin(shoe.angle))
        expect(shoe.y + lowerEdge).toBeLessThanOrEqual(1e-6)
      }
    }
  })

  it('uses the eased progress of the actual path and stops sampling a cancelled or replaced trip', () => {
    const clock = { progress: null as number | null }
    const first = { effect: { getComputedTiming: () => clock } }
    const second = { effect: { getComputedTiming: () => ({ progress: .375 }) } }
    const animate = vi.fn().mockReturnValueOnce(first).mockReturnValueOnce(second)
    const actor = { animate } as unknown as HTMLElement
    const path = [{ x: 10, y: 20 }, { x: 154, y: 20 }]
    expect(currentStride(actor)).toBeUndefined()
    expect(startTravel(actor, path, 144, 2304, false)).toBe(first)
    expect(animate).toHaveBeenCalledWith([
      { transform: 'translate3d(10px, 20px, 0)' }, { transform: 'translate3d(154px, 20px, 0)' },
    ], expect.objectContaining({ duration: 2304, fill: 'forwards' }))
    expect(currentStride(actor)).toBeUndefined()
    for (const progress of [0, .18, .18, .62, 1]) {
      clock.progress = progress
      expect(currentStride(actor)).toEqual(gaitFrame(planGait(144, 2304, false), progress))
    }
    clock.progress = null
    expect(currentStride(actor)).toBeUndefined()
    const returning = [{ x: 154, y: 20 }, { x: 54, y: 20 }]
    expect(startTravel(actor, returning, 100, 440, true)).toBe(second)
    clock.progress = .9
    expect(currentStride(actor)).toEqual(gaitFrame(planGait(100, 440, true), .375))
  })
})
