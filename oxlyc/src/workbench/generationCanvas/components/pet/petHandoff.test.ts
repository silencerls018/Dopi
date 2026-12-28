import { describe, expect, it } from 'vitest'
import { createPetHandoff, menuThrowOrigin, PET_HANDOFF_EVENT, type PetHandoffDetail } from './petHandoff'

describe('a menu toss across the canvas', () => {
  const box = (left: number, top: number, width: number, height: number) =>
    ({ left, top, width, height, right: left + width, bottom: top + height }) as DOMRect
  const board = box(100, 50, 1800, 1200)
  it.each([98, 196, 294])('launches at the visible node centre with the pet at size %i', size => {
    const card = box(750, 410, 400, 260)
    for (const x of [110, 1560]) {
      const origin = menuThrowOrigin(card, box(x, 880, size, size), board)!
      expect(x + size * origin.x).toBeCloseTo(950)
      expect(880 + size * origin.y).toBeCloseTo(540)
      expect(origin.side).toBe(x === 110 ? 1 : -1)
      expect(origin.toss!.lift * size).toBeLessThanOrEqual(155)
    }
  })
  it('starts in view for a clipped node and skips an invisible source', () => {
    const actor = box(1600, 50, 98, 98)
    const from = menuThrowOrigin(box(-100, -20, 300, 100), actor, board)!
    expect(from.x * 98 + 1600).toBeCloseTo(150)
    expect(from.toss?.lift).toBe(0)
    expect(menuThrowOrigin(box(-500, 50, 100, 100), actor, board)).toBeUndefined()
  })
})

function setup(accept = true, wireSide?: PetHandoffDetail['wireSide']) {
  const phases: string[] = []
  const drops: PetHandoffDetail[] = []
  const rect = { left: 100, top: 200, width: 100, height: 100 }
  const actor = Object.assign(new EventTarget(), {
    isConnected: true, disabled: false, dataset: { petPose: 'idle' }, matches: () => false,
    closest: () => null, checkVisibility: () => true, getBoundingClientRect: () => ({ ...rect }),
    contains: (node: unknown): boolean => node === actor,
  })
  actor.addEventListener(PET_HANDOFF_EVENT, e => {
    expect((e as CustomEvent<PetHandoffDetail>).detail.wireSide).toBe(wireSide)
    const { nodeId, phase } = (e as CustomEvent<PetHandoffDetail>).detail
    phases.push(nodeId + ':' + phase)
    if (phase === 'drop') drops.push((e as CustomEvent<PetHandoffDetail>).detail)
    if (accept && phase === 'drop') e.preventDefault()
  })
  const view = { front: 'stage' }
  const stage = {
    ownerDocument: { elementFromPoint: () => view.front },
    contains: (node: unknown) => node === 'stage',
    closest: (selector: string): unknown => selector === '.generation-canvas-v2__stage' ? stage : { querySelector: () => actor },
  }
  return { target: createPetHandoff(stage as unknown as HTMLElement, 'shot', wireSide)!, rect, view, phases, drops }
}

const atPet = { clientX: 150, clientY: 250 }
describe('pet handoff during a canvas gesture', () => {
  it.each(['left', 'right'] as const)('retains the %s port from preview through release', side => {
    const { target, phases, drops } = setup(true, side)
    target.move(atPet)
    target.move({ clientX: 80, clientY: 20 })
    target.move(atPet)
    expect(target.drop(atPet)).toBe(true)
    expect(phases).toEqual(['shot:enter', 'shot:leave', 'shot:enter', 'shot:drop'])
    expect(drops[0].from).toBeUndefined()
  })
  it('uses the resized actor on release and remembers which way a centred card arrived', () => {
    const { target, rect, drops } = setup()
    target.move({ clientX: 370, clientY: 250 })
    target.move(atPet)
    Object.assign(rect, { left: 24, top: 40, width: 300, height: 300 })
    expect(target.drop({ clientX: 174, clientY: 220 })).toBe(true)
    expect(drops[0].from).toEqual({ x: .5, y: .6, side: 1 })
  })
  it('can finish before the first animation frame and requires an active recipient', () => {
    const { target, phases } = setup()
    expect(target.drop(atPet)).toBe(true)
    target.cancel()
    expect(phases).toEqual(['shot:drop'])
    expect(setup(false).target.drop(atPet)).toBe(false)
  })

  it('clears the offer once when a floating panel covers the pet', () => {
    const { target, view, phases } = setup()
    expect(target.move(atPet)).toBe(true)
    expect(target.move(atPet)).toBe(true)
    view.front = 'chat'
    expect(target.drop(atPet)).toBe(false)
    target.cancel()
    expect(phases).toEqual(['shot:enter', 'shot:leave'])
  })

  it('checks the live location on release, even after a stationary preview', () => {
    const { target, rect, phases } = setup()
    target.move(atPet)
    rect.left += 150
    expect(target.drop(atPet)).toBe(false)
    expect(phases).toEqual(['shot:enter', 'shot:leave'])
  })
})
