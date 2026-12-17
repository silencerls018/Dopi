import { describe, expect, it } from 'vitest'
import { atCover, canvasRim, findPetHideout, planHideout } from './petHideout'
import { measureGarden } from './petStage'
import type { PetRect } from './petPaths'

const card = { left: 300, top: 240, right: 520, bottom: 440 }
const centre = { x: 400, y: 370 }

// Exercise the actual screen-space measurements with a scaled and offset stage.
function garden(nodes: PetRect[], other: PetRect[] = [], chat?: PetRect) {
  const screen = (r: PetRect) => ({
    left: 10 + r.left * 2, top: 20 + r.top * 2, right: 10 + r.right * 2, bottom: 20 + r.bottom * 2,
    width: (r.right - r.left) * 2, height: (r.bottom - r.top) * 2,
  })
  return measureGarden({
    clientWidth: 960, clientHeight: 720,
    getBoundingClientRect: () => screen({ left: 0, top: 0, right: 960, bottom: 720 }),
    querySelectorAll: () => [...other, ...nodes, ...(chat ? [chat] : [])].map(rect => ({
      closest: (selector: string) => rect === chat && selector.includes('[data-pet-chat]') ? {} : null,
      matches: () => nodes.includes(rect), getBoundingClientRect: () => screen(rect),
    })),
  } as unknown as HTMLElement)
}

describe('pet hideouts', () => {
  it.each([
    ['left', { x: 70, y: 350 }, { x: 55, y: 350 }],
    ['right', { x: 895, y: 350 }, { x: 905, y: 350 }],
    ['top', { x: 400, y: 120 }, { x: 400, y: 110 }],
    ['bottom', { x: 400, y: 689 }, { x: 400, y: 702 }],
  ] as const)('finds the %s canvas rim without needing a node', (edge, point, anchor) => {
    expect(canvasRim(garden([]), point)).toEqual({ edge, anchor })
  })

  it('leaves edge controls alone and never reaches for a distant edge', () => {
    const controls = [{ left: 0, top: 305, right: 4, bottom: 360 }]
    expect(canvasRim(garden([], controls), { x: 75, y: 380 })).toBeUndefined()
    expect(canvasRim(garden([]), centre)).toBeUndefined()
  })

  it.each([
    ['left', { x: 165, y: 370 }, { x: 247, y: 370 }],
    ['right', { x: 680, y: 370 }, { x: 573, y: 370 }],
    ['top', { x: 400, y: 120 }, { x: 400, y: 228 }],
    ['bottom', { x: 400, y: 635 }, { x: 400, y: 544 }],
  ] as const)('approaches the %s edge without covering the card', (edge, feet, anchor) => {
    expect(findPetHideout(garden([card]), feet, 0.7)).toEqual({ edge, anchor })
  })

  it('excludes toolbars, tiny or remote nodes and hidden edges', () => {
    const feet = { x: 165, y: 370 }
    expect(findPetHideout(garden([], [card]), feet, 0)).toBeUndefined()
    expect(findPetHideout(garden([{ ...card, right: 320, bottom: 268 }]), feet, 0)).toBeUndefined()
    expect(findPetHideout(garden([{ ...card, left: 700, right: 930 }]), feet, 0)).toBeUndefined()
    expect(findPetHideout(garden([card]), centre, 0)).toBeUndefined()
    expect(findPetHideout(garden([{ ...card, left: -50, right: 18 }]), feet, 0)).toBeUndefined()
  })

  it('does not shortcut across a node, composer or tool strip, even if the anchor is clear', () => {
    const feet = { x: 65, y: 370 }
    const obstacle = { left: 170, top: 150, right: 175, bottom: 545 }
    expect(findPetHideout(garden([card], [obstacle]), feet, 0)).toBeUndefined()
    expect(findPetHideout(garden([card, obstacle]), feet, 0)).toBeUndefined()
    expect(findPetHideout(garden([card], [{ left: 350, right: 475, top: 199, bottom: 235 }]),
      { x: 400, y: 144 }, 0)).toBeUndefined()
  })

  it('varies the reachable side for two nearby cards', () => {
    const field = garden([card, { ...card, left: 780, right: 940 }])
    const feet = { x: 650, y: 365 }
    expect(findPetHideout(field, feet, 0)?.edge).toBe('right')
    expect(findPetHideout(field, feet, 0.99)?.edge).toBe('left')
  })

  it('keeps the garden stationary when the assistant opens next to it', () => {
    const panel = { left: 370, top: 385, right: 763, bottom: 632 }
    const before = garden([card])
    expect(garden([card], [], panel).home).toEqual(before.home)
    expect(garden([card], [panel]).home).not.toEqual(before.home)
  })

  it('can play again from the current cover and stops when it moves or disappears', () => {
    const field = garden([card])
    const trip = planHideout(field, { x: 247, y: 389 }, 0)!
    expect(trip.card).toBe(field.nodes[0].element)
    expect(trip.anchor.x).toBe(247)
    expect(trip.anchor.y).toBeLessThan(389)
    expect(planHideout(field, { x: 247, y: 389 }, .99)?.anchor.y).toBeGreaterThan(389)
    expect(atCover(field, trip, trip.card)).toBe(trip.card)
    expect(atCover(garden([]), trip, trip.card)).toBeUndefined()
    expect(atCover(garden([card]), trip, trip.card)).toBeUndefined()
    field.blocks[0].left += 20
    expect(atCover(field, trip, trip.card)).toBeUndefined()
  })

  it('uses a walkable route to distant cover, never an empty stage or a toolbar', () => {
    const start = { x: 84, y: 370 }
    const far = { ...card, left: 680, right: 905 }
    const trip = planHideout(garden([far]), start, .45)!
    expect(trip.path.at(-1)).toEqual(trip.anchor)
    expect(trip.edge).toBe('left')
    expect(planHideout(garden([]), start, .45)).toBeUndefined()
    expect(planHideout(garden([], [far]), start, .45)).toBeUndefined()
    const wall = { left: 360, right: 380, top: 0, bottom: 720 }
    expect(planHideout(garden([far], [wall]), start, .45)).toBeUndefined()
  })
})
