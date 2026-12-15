import { describe, expect, it } from 'vitest'
import { petWalkTarget, type PetRect } from './petPaths'
import { distance, measureGarden } from './petStage'
import { createWorkMoves, knockPath, workDestination } from './petWorkMoves'

function layout(chat: PetRect, reply: PetRect) {
  const box = (rect: PetRect) => ({ ...rect, width: rect.right - rect.left, height: rect.bottom - rect.top })
  const blocks = [chat, reply].flatMap(rect => {
    const panel = {
      matches: () => false, closest: (s: string): object | null => s.includes('[data-pet-chat]') ? panel : null,
      getBoundingClientRect: () => box(rect),
    }
    return [panel, { ...panel, getBoundingClientRect: () => box({ ...rect, top: rect.top + 10 }) }]
  })
  return measureGarden({
    clientWidth: 900, clientHeight: 670,
    getBoundingClientRect: () => box({ left: 0, top: 0, right: 900, bottom: 670 }),
    querySelectorAll: () => [...blocks, {
      closest: (selector: string) => selector === '[data-pet-choices]' ? {} : null,
      getBoundingClientRect: () => { throw new Error('The hand-held choices cannot block their own carrier') },
    }],
  } as unknown as HTMLElement)
}

describe('assistant work movements', () => {
  const workMoves = createWorkMoves(() => .42)
  it.each(['thinking', 'reading', 'writing', 'working', 'creating'] as const)(
    'shuffles all 20 busy routines including sorting during %s, even across short tasks', phase => {
      const next = createWorkMoves(() => .65)
      const routines = new Set<string>()
      for (let batch = 0; batch < 4; batch++) {
        let sorted = false
        for (let i = 0; i < 5; i++) {
          const actions = next(phase, 0, false).map(beat => beat.action)
          expect(actions.every(a => a && !['ask', 'oops', 'gift', 'happy'].includes(a))).toBe(true)
          sorted ||= actions.includes('sort')
          routines.add(actions.join())
          next('done', 0, false)
          next('idle', 0, false)
        }
        expect(sorted).toBe(true)
      }
      expect(routines.size).toBe(20)
    },
  )

  it('allows a first-beat sort, ignores the real tool when drawing and leaves alerts alone', () => {
    const rolls = [.61, 0]
    const next = createWorkMoves(() => rolls.shift() ?? .5)
    expect(next('thinking', 0, false)[0].action).toBe('sort')
    const sorter = createWorkMoves(() => .61)
    expect(sorter('reading', 1, false, 'attachment').some(step => step.action === 'sort')).toBe(true)
    expect(next('waiting', 0, false)[0].action).toBe('ask')
    expect(next('error', 0, false)[0].action).toBe('oops')
    expect(next('done', 0, false)[0].action).toBe('gift')
    expect(next('thinking', 0, true)[0].action).toBe('ponder')
    expect(createWorkMoves(() => 0)('thinking', 0, false)[0].action).toBe('ponder')
  })

  it.each(['idle', 'thinking', 'reading', 'writing', 'creating', 'working', 'waiting'] as const)(
    'varies a quiet %s sequence between strides', phase => {
      const first = workMoves(phase, 0, false)
      expect(first).not.toEqual(workMoves(phase, 1, false))
      expect(new Set(first.map(beat => beat.pose)).size).toBeGreaterThan(1)
      expect(first.every(beat => beat.ms > 0 && !beat.line)).toBe(true)
      const duration = first.reduce((sum, beat) => sum + beat.ms, 0)
      expect(duration).toBeGreaterThanOrEqual(6000)
      expect(duration).toBeLessThanOrEqual(8500)
    },
  )

  it('has just one still pose for each state when reduced motion is enabled', () => {
    for (const phase of ['idle', 'thinking', 'reading', 'writing', 'creating', 'working', 'waiting', 'done', 'error'] as const) {
      const still = workMoves(phase, 0, true)
      expect(still).toHaveLength(1)
      expect(still).toEqual(workMoves(phase, 1, true))
      expect(still[0].effect).toBeUndefined()
    }
  })

  it('keeps blinks brief and gives the picture handoff a quiet first pose', () => {
    const rounds = [0, 1, 2].map(round => workMoves('idle', round, false))
    expect(rounds[0][0].ms).toBeGreaterThanOrEqual(2800)
    const blinks = rounds.flat().filter(beat => beat.pose === 'blink')
    expect(blinks.length).toBeGreaterThan(0)
    expect(blinks.every(beat => beat.ms >= 100 && beat.ms <= 180)).toBe(true)
    expect(rounds.flat().every(beat => beat.pose === 'blink' || beat.ms >= 1900)).toBe(true)
  })

  it('avoids flashing back and forth on a choice, a delivery or a problem', () => {
    for (const phase of ['waiting', 'done', 'error'] as const) {
      for (const round of [0, 1]) {
        const actions = workMoves(phase, round, false)
        expect(actions).toHaveLength(2)
        expect(actions.every(action => action.ms >= 2500)).toBe(true)
        expect(actions.filter(action => action.effect)).toHaveLength(phase === 'done' ? 1 : 0)
      }
    }
  })

  it('uses just the outer windows and keeps the full stride in free space', () => {
    const chat = { left: 250, top: 240, right: 540, bottom: 651 }
    const reply = { left: 145, top: 10, right: 690, bottom: 96 }
    const field = layout(chat, reply)
    expect(field.raw).toEqual([chat, reply])
    const from = field.home!
    for (const [roll, expected] of [[0, 80], [.5, 102], [1, 124]]) {
      const to = workDestination(field, from, 1, roll)!
      expect(distance(from, to)).toBeCloseTo(expected)
      expect(petWalkTarget(field.bounds, field.blocks, from, to)).toEqual(to)
    }
  })

  it('stays at the desk rather than clipping through a crowded workspace', () => {
    const wall = { left: 0, top: 0, right: 900, bottom: 670 }
    expect(workDestination(layout(wall, wall), { x: 520, y: 320 }, 4, .6)).toBeUndefined()
  })
})

describe('requesting a choice', () => {
  const empty = { left: 0, top: 0, right: 0, bottom: 0 }
  const feet = { x: 770, y: 485 }

  it.each([[225, 301, 240], [675, 599, 240], [115, 191, 170]])(
    'stops on the inward side of the pointer at x=%i with room for buttons', (x, end, y) => {
      const path = knockPath(layout(empty, empty), feet, { x, y })
      expect(path).toHaveLength(1)
      expect(path[0].end).toEqual({ x: end, y: y + 49 })
      expect(path[0].ms).toBeLessThanOrEqual(1220)
    },
  )

  it('uses one short time budget even when rounding a floating window', () => {
    const field = layout({ left: 375, top: 196, right: 528, bottom: 474 }, empty)
    const path = knockPath(field, feet, { x: 155, y: 422 })
    expect(path.length).toBeGreaterThan(1)
    expect(path.at(-1)?.end).toEqual({ x: 231, y: 471 })
    expect(path.reduce((n, leg) => n + leg.ms, 0)).toBeLessThan(1230)
    let from = feet
    for (const { end } of path) {
      expect(petWalkTarget(field.bounds, field.blocks, from, end)).toEqual(end)
      from = end
    }
  })

  it('knocks in place when the pointer has left the stage or is behind an impassable wall', () => {
    const wall = { left: 370, top: 0, right: 450, bottom: 670 }
    const field = layout(wall, empty)
    expect(knockPath(field, feet, { x: 55, y: 440 })).toEqual([])
    expect(knockPath(field, feet, { x: -12, y: 120 })).toEqual([])
    expect(knockPath(field, feet, { x: 520, y: Number.NaN })).toEqual([])
  })
})
