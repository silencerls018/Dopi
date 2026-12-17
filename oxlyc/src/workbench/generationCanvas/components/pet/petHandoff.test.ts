import { describe, expect, it } from 'vitest'
import { createPetHandoff, PET_HANDOFF_EVENT, type PetHandoffDetail } from './petHandoff'

function setup(accept = true, wireSide?: PetHandoffDetail['wireSide']) {
  const phases: string[] = []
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
    if (accept && phase === 'drop') e.preventDefault()
  })
  const view = { front: 'stage' }
  const stage = {
    ownerDocument: { elementFromPoint: () => view.front },
    contains: (node: unknown) => node === 'stage',
    closest: (selector: string): unknown => selector === '.generation-canvas-v2__stage' ? stage : { querySelector: () => actor },
  }
  return { target: createPetHandoff(stage as unknown as HTMLElement, 'shot', wireSide)!, rect, view, phases }
}

const atPet = { clientX: 150, clientY: 250 }
describe('pet handoff during a canvas gesture', () => {
  it.each(['left', 'right'] as const)('retains the %s port from preview through release', side => {
    const { target, phases } = setup(true, side)
    target.move(atPet)
    target.move({ clientX: 80, clientY: 20 })
    target.move(atPet)
    expect(target.drop(atPet)).toBe(true)
    expect(phases).toEqual(['shot:enter', 'shot:leave', 'shot:enter', 'shot:drop'])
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
