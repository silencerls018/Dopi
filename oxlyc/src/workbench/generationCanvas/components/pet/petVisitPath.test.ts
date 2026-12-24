import { describe, expect, it } from 'vitest'
import { petWalkTarget, type PetRect } from './petPaths'
import { bubbleOffset, distance, measureGarden, visitBubble } from './petStage'
import { findVisitPath, nextBiteDock, petRoute } from './petVisitPath'
import { danceAisle, puppyDanceRoute } from './petCelebration'

const card = { left: 300, top: 240, right: 520, bottom: 440 }

function layout(target: PetRect = card, other: PetRect[] = [], size?: number) {
  const screen = (r: PetRect) => ({
    left: 10 + r.left * 2, top: 20 + r.top * 2, right: 10 + r.right * 2, bottom: 20 + r.bottom * 2,
    width: (r.right - r.left) * 2, height: (r.bottom - r.top) * 2,
  })
  return measureGarden({
    clientWidth: 960, clientHeight: 720,
    getBoundingClientRect: () => screen({ left: 0, top: 0, right: 960, bottom: 720 }),
    querySelectorAll: () => [...other, target].map(rect => ({
      closest: () => null, matches: () => rect === target, getBoundingClientRect: () => screen(rect),
    })),
  } as unknown as HTMLElement, size)
}

it.each([98, 294])('finds separate places to dance around a tiny result at sprite size %i', size => {
  const thumbnail = { left: 470, top: 310, right: 494, bottom: 326 }
  const field = layout(thumbnail, [], size)
  const feet = { x: 770, y: 540 }
  expect(findVisitPath(field, feet, field.nodes[0], false, true)).toBeUndefined()
  const visit = danceAisle(field, feet, thumbnail)!
  expect(visit.anchor.x - size / 2).toBeGreaterThan(thumbnail.right)
  expect(visit.path.at(-1)).toEqual(visit.anchor)
  const puppy = puppyDanceRoute(field, feet, thumbnail, visit.anchor)!
  expect(puppy.path.at(-1)!.x + 41).toBeLessThan(thumbnail.left)
  expect(puppy.left).toBe(false)
})

describe('returning to the garden', () => {
  const feet = { x: 100, y: 240 }
  const home = { x: 860, y: 215 }
  it('stays straight on a clear board, including a zero-length trip', () => {
    const field = layout({ ...card, top: 300 })
    expect(petRoute(field, feet, home)).toEqual([home])
    expect(petRoute(field, home, home)).toEqual([home])
  })

  it('winds around alternating walls with a legal full stride for every leg', () => {
    const field = layout({ left: 700, right: 720, top: -50, bottom: 350 }, [
      { left: 220, right: 240, top: -20, bottom: 350 },
      { left: 470, right: 490, top: 330, bottom: 760 },
    ])
    const route = petRoute(field, feet, home)!
    expect(route).toEqual([
      { x: 167, y: 454 }, { x: 293, y: 454 }, { x: 417, y: 318 },
      { x: 543, y: 318 }, { x: 647, y: 454 }, { x: 773, y: 454 }, home,
    ])
    let start = feet
    for (const end of route) {
      expect(petWalkTarget(field.bounds, field.blocks, start, end)).toEqual(end)
      start = end
    }
  })

  it('rejects offscreen, covered and unreachable destinations without partial paths', () => {
    const field = layout({ left: 430, right: 450, top: -10, bottom: 800 })
    const inside = { x: 440, y: 310 }
    expect(petRoute(field, feet, home)).toBeUndefined()
    expect(petRoute(field, feet, inside)).toBeUndefined()
    expect(petRoute(field, inside, inside)).toBeUndefined()
    expect(petRoute(field, home, { x: 910, y: 300 })).toBeUndefined()
    expect(petRoute(field, { x: NaN, y: 330 }, home)).toBeUndefined()
  })
})

describe('pet visits', () => {
  it('pounces to the top and both clear sides without covering a title', () => {
    const field = layout()
    const start = { edge: 'left' as const, anchor: { x: 247, y: 389 } }
    const hop = (from: typeof start | NonNullable<ReturnType<typeof nextBiteDock>>, index: number) =>
      nextBiteDock(field, field.nodes[0].element!, from, index)!
    const top = hop(start, 0), right = hop(top, 1), left = hop(right, 2)
    expect([top.edge, right.edge, left.edge]).toEqual(['top', 'right', 'left'])
    expect(top.anchor).toEqual({ x: 410, y: 228 })
    expect(right.anchor.x).toBe(573)
    expect(left.anchor.x).toBe(247)
    const blocked = layout(card, [
      { left: 290, right: 530, top: 210, bottom: 240 },
      { left: 540, right: 750, top: 130, bottom: 600 },
    ])
    const only = nextBiteDock(blocked, blocked.nodes[0].element!, start, 0)!
    expect(only.edge).toBe('left')
    expect(only.anchor.y).not.toBe(start.anchor.y)
    expect(nextBiteDock(blocked, field.nodes[0].element!, start, 0)).toBeUndefined()
  })

  it('keeps a short line legible in a narrow lane between cards', () => {
    const field = layout({ left: 570, right: 850, top: 300, bottom: 510 }, [
      { left: 160, right: 440, top: 235, bottom: 445 },
      { left: 570, right: 670, top: 266, bottom: 295 },
    ])
    const head = { x: 517, y: 454 }
    const bubble = visitBubble(field, head)!
    expect(bubble.width).toBe(122)
    expect(head.x + bubble.x).toBeGreaterThan(440)
    expect(head.x + bubble.x + bubble.width!).toBeLessThan(570)
  })

  it.each([.2, .35, .5, 1])('keeps the mouth and its climb on a card at %sx zoom', scale => {
    const node = { left: 280, right: 280 + 280 * scale, top: 320, bottom: 320 + 210 * scale }
    const field = layout(node, [
      { ...node, top: node.top - 28 * scale, bottom: node.top },
      { ...node, top: node.bottom, bottom: node.bottom + 256 * scale },
    ])
    const trip = findVisitPath(field, { x: 120, y: 380 }, field.nodes[0], true)!
    expect(trip.edge).toBe('left')
    const mouth = trip.anchor.y - 46
    expect(mouth - 12).toBeGreaterThanOrEqual(node.top + 12)
    expect(mouth).toBeLessThanOrEqual(node.bottom - 12)
  })

  it('can rest both hands on a 20% zoom thumbnail', () => {
    const field = layout({ left: 280, right: 336, top: 320, bottom: 362 })
    const visit = findVisitPath(field, { x: 335, y: 215 }, field.nodes[0])
    expect(visit?.edge).toBe('top')
    expect(visit?.anchor).toEqual({ x: 308, y: 308 })
  })
  it.each([
    ['left', { x: 160, y: 389 }, { x: 247, y: 389 }],
    ['right', { x: 740, y: 389 }, { x: 573, y: 389 }],
    ['top', { x: 410, y: 120 }, { x: 410, y: 228 }],
  ] as const)('docks at the %s edge with no minimum distance', (edge, from, anchor) => {
    const field = layout()
    expect(findVisitPath(field, from, field.nodes[0])).toEqual({ edge, anchor, travel: distance(from, anchor), path: [anchor] })
    expect(findVisitPath(field, anchor, field.nodes[0])?.travel).toBe(0)
  })

  it('moves the hands out of a control even if it only covers six pixels inside the card', () => {
    const field = layout(card, [{ left: 306, right: 336, top: 260, bottom: 300 }])
    const visit = findVisitPath(field, { x: 120, y: 389 }, field.nodes[0])
    expect(visit?.edge).toBe('left')
    expect(visit?.anchor.y).toBe(404)
  })

  it('peeks slightly higher to fit dialogue between neighbouring cards', () => {
    const field = layout({ left: 160, right: 440, top: 235, bottom: 445 }, [
      { left: 570, right: 850, top: 300, bottom: 510 },
      { left: 160, right: 250, top: 201, bottom: 228 },
    ])
    expect(bubbleOffset(field, { x: 493, y: 389 })).toBeUndefined()
    const visit = findVisitPath(field, { x: 890, y: 621 }, field.nodes[0])!
    expect(visit.anchor).toEqual({ x: 493, y: 337 })
    expect(bubbleOffset(field, visit.anchor)).toBeDefined()
  })

  it('goes around a narrow obstacle and validates every leg against all padded boxes', () => {
    const field = layout({ left: 660, right: 850, top: 200, bottom: 460 },
      [{ left: 310, right: 380, top: 300, bottom: 410 }])
    const feet = { x: 90, y: 379 }
    const visit = findVisitPath(field, feet, field.nodes[0])!
    expect(visit.path).toEqual([{ x: 257, y: 288 }, { x: 433, y: 288 }, visit.anchor])
    let start = feet, travel = 0
    for (const end of visit.path) {
      expect(petWalkTarget(field.bounds, field.blocks, start, end)).toEqual(end)
      travel += distance(start, end)
      start = end
    }
    expect(visit.travel).toBeCloseTo(travel)
  })

  it('does not cross a wall, climb under a title, or walk to a covered node', () => {
    const wall = { left: 174, right: 175, top: -10, bottom: 820 }
    const full = { left: 20, top: 240, right: 940, bottom: 460 }
    const title = { left: 2, right: 958, top: 202, bottom: 238 }
    const field = layout(card, [wall])
    expect(findVisitPath(field, { x: 75, y: 350 }, field.nodes[0])).toBeUndefined()
    const blocked = layout(full, [title])
    expect(findVisitPath(blocked, { x: 400, y: 150 }, blocked.nodes[0])).toBeUndefined()
    const covered = layout(card, [{ ...card }])
    expect(findVisitPath(covered, { x: 730, y: 370 }, covered.nodes[0])).toBeUndefined()
  })

  it('avoids invalid starts, stale nodes and narrow slivers at the viewport edge', () => {
    const field = layout()
    expect(findVisitPath(field, { x: 301, y: 300 }, field.nodes[0])).toBeUndefined()
    expect(findVisitPath(field, { x: 0, y: 400 }, field.nodes[0])).toBeUndefined()
    expect(findVisitPath(field, { x: 90, y: 420 }, card)).toBeUndefined()
    const hidden = layout({ ...card, left: -140, right: 15 })
    expect(findVisitPath(hidden, { x: 330, y: 420 }, hidden.nodes[0])).toBeUndefined()
  })
})
