import { expect, it } from 'vitest'
import { hitRibbon, scriptAnchors, scriptCurve, scriptOrigin } from './petScriptPaint'
import { ARRIVAL_MS, cardRoute, flightPoint, RELEASE_MS } from './petScriptPaintCard'
import { actions, outfits } from './petWardrobe'

it('mirrors the ribbon knot and hand independently in all four work atlases', () => {
  const rect = { left: 50, top: 320, right: 204, bottom: 474 }
  for (const outfit of outfits) {
    for (const action of actions) {
      const front = scriptAnchors(rect, 'idle', outfit, action)
      const back = scriptAnchors(rect, 'idle', outfit, action, true)
      expect(front.pin.y).toBeLessThan(front.hand.y)
      for (const key of ['pin', 'hand'] as const) {
        expect(front[key].x + back[key].x).toBeCloseTo(rect.left + rect.right)
        expect(front[key].y).toBe(back[key].y)
        expect(front[key].x).toBeGreaterThan(rect.left)
        expect(front[key].x).toBeLessThan(rect.right)
        expect(front[key].y).toBeGreaterThan(rect.top)
        expect(front[key].y).toBeLessThan(rect.bottom)
      }
    }
  }
  expect(scriptAnchors(rect, 'idle', 'lilac', 'ask').hand).toEqual({ x: 110, y: 402.5 })
  expect(scriptAnchors(rect, 'idle', 'mint', 'ask').hand).toEqual({ x: 167, y: 395.5 })
})

it('keeps both ends pinned while a tug stretches and rebounds', () => {
  const pin = { x: 400, y: 120 }
  const tug = { t: .45, dy: 52, released: 500 }
  for (const origin of [{ x: 130, y: 90 }, { x: 580, y: 90 }, { x: 400, y: 410 }]) {
    expect(scriptCurve(origin, pin, 0, 500, tug)).toEqual(origin)
    expect(scriptCurve(origin, pin, 1, 500, tug).x).toBeCloseTo(pin.x)
    expect(scriptCurve(origin, pin, 1, 500, tug).y).toBeCloseTo(pin.y)
    const stretch = (ms: number) => scriptCurve(origin, pin, tug.t, ms, tug).y - scriptCurve(origin, pin, tug.t, ms).y
    expect(stretch(500)).toBeCloseTo(tug.dy)
    expect(stretch(670)).toBeLessThan(0)
    expect(Math.abs(stretch(1700))).toBeLessThan(.25)
  }
  const beside = scriptCurve({ x: 400, y: 410 }, pin, .5, 0)
  expect(Math.abs(beside.x - pin.x)).toBeGreaterThan(48)
  const straight = { x: 400, y: 520 }
  expect(scriptCurve(pin, straight, .25, 0).x).toBeGreaterThan(425)
  expect(scriptCurve(pin, straight, .75, 0).x).toBeLessThan(385)
  const west = { ...pin, exit: -1 }
  expect(scriptCurve(west, straight, .25, 0).x).toBeLessThan(375)
  const pull = { t: .5, dx: -34, dy: 0 }
  expect(scriptCurve(west, straight, .5, 0, pull).x).toBeCloseTo(scriptCurve(west, straight, .5, 0).x - 34)
})

it('keeps the selected port, even when routing around the opposite side of a card', () => {
  const width = 1430
  for (const mirror of [false, true]) {
    const x = (n: number) => mirror ? width - n : n
    const card = { left: x(mirror ? 850 : 570), right: x(mirror ? 570 : 850), top: 300, bottom: 580 }
    const pin = { x: x(1310), y: 722 }
    for (const side of ['left', 'right'] as const) {
      const from = scriptOrigin(card, pin, width, 900, false, side)!
      expect(from.x).toBe(card[side])
      expect(from.y).toBe(440)
      expect(scriptCurve(from, pin, .005, 0).x - from.x > 0).toBe(side === 'right')
      for (const time of [0, 860, 2810]) {
        const points = Array.from({ length: 101 }, (_, i) => scriptCurve(from, pin, i / 100, time))
        expect(points[0]).toEqual({ x: card[side], y: 440 })
        expect(points[100].x).toBeCloseTo(pin.x)
        expect(points[100].y).toBeCloseTo(pin.y)
        expect(points.some(p => p.x > card.left && p.x < card.right && p.y > card.top && p.y < card.bottom)).toBe(false)
      }
      const tug = { t: .5, dx: 23, dy: -32 }
      const resting = scriptCurve(from, pin, tug.t, 1250)
      expect(scriptCurve(from, pin, tug.t, 1250, tug)).toEqual({ x: resting.x + 23, y: resting.y - 32 })
    }
  }
})

it('leaves the original document strand on the type line instead of a generic node port', () => {
  const page = { left: 50, top: 60, right: 154, bottom: 186 }
  const pin = { x: 465, y: 470 }
  const document = scriptOrigin(page, pin, 1024, 670, true)
  expect(document).toEqual({ x: 116, y: 116, exit: 1 })
  expect(scriptOrigin(page, pin, 1024, 670, true, 'left')).toEqual(document)
  expect(scriptOrigin(page, pin, 1024, 670, false, 'right')?.route).toBeUndefined()
  expect(scriptOrigin({ ...page, left: -12 }, pin, 1024, 670, false, 'left')).toBeUndefined()
})

it('clips an explicit connection outside each edge without inventing an onscreen port', () => {
  const pin = { x: 360, y: 210 }
  for (const [x, y] of [[-20000, 140], [25000, 1100], [5, -88000], [1200, 5400]]) {
    const card = { left: x - 180, right: x, top: y - 70, bottom: y + 70 }
    const origin = scriptOrigin(card, pin, 840, 540, false, 'right', pin.x, true)!
    expect(origin.x < 0 || origin.x > 840 || origin.y < 0 || origin.y > 540).toBe(true)
    expect(Math.max(-origin.x, origin.x - 840, -origin.y, origin.y - 540)).toBeCloseTo(24)
    expect((origin.x - pin.x) / (x - pin.x)).toBeCloseTo((origin.y - pin.y) / (y - pin.y))
    expect(scriptCurve(origin, pin, 1, 500).x).toBeCloseTo(pin.x)
    expect(scriptCurve(origin, pin, 1, 500).y).toBeCloseTo(pin.y)
  }
})

it('keeps a direct curve behind the expanded conversation', () => {
  const pin = { x: 1310, y: 722 }
  const chat = { left: 882, right: 1233, top: 376, bottom: 831 }
  const node = { left: 590, right: 850, top: 535, bottom: 745 }
  const origin = scriptOrigin(node, pin, 1430, 900, false, 'right')!
  const points = Array.from({ length: 101 }, (_, i) => scriptCurve(origin, pin, i / 100, 640))
  expect(origin.route).toBeUndefined()
  expect(points.some(p => p.x > chat.left && p.x < chat.right && p.y > chat.top && p.y < chat.bottom)).toBe(true)
})

it('launches from the real hand, clears the upper border and reaches either side of a narrow canvas', () => {
  const hand = { x: 140, y: 200 }
  expect(RELEASE_MS).toBeLessThan(ARRIVAL_MS)
  expect(ARRIVAL_MS).toBe(1490)
  for (const tray of [{ x: 10, y: 14 }, { x: 285, y: 25 }]) {
    expect(flightPoint(hand, tray, .65, 300, 220).y).toBeGreaterThanOrEqual(51)
    expect(flightPoint(hand, tray, 0, 300, 220)).toEqual(hand)
    expect(flightPoint(hand, tray, 1, 300, 220).x).toBeCloseTo(tray.x)
    expect(flightPoint(hand, tray, 1, 300, 220).y).toBeCloseTo(tray.y)
    for (let i = 1; i < 100; i++) {
      const p = flightPoint(hand, tray, i / 100, 300, 220)
      expect(p.x).toBeGreaterThan(0)
      expect(p.y).toBeGreaterThan(0)
      expect(p.x).toBeLessThan(300)
      expect(p.y).toBeLessThan(220)
    }
  }
})

it('lets the user pull between samples on wide screens and ignores both occupied ends', () => {
  const strand = Array.from({ length: 57 }, (_, i) => ({ x: i * 50, y: 80 }))
  expect(hitRibbon(strand, { x: 1425, y: 82 }, 9)).toBeCloseTo(28.5 / 56)
  expect(hitRibbon(strand, { x: 1425, y: 92 }, 9)).toBeUndefined()
  expect(hitRibbon(strand, { x: 1425, y: 92 }, 13)).toBeCloseTo(28.5 / 56)
  expect(hitRibbon(strand, { x: 50, y: 80 }, 13)).toBeUndefined()
  expect(hitRibbon(strand, { x: 2750, y: 80 }, 13)).toBeUndefined()
})

it('takes both mirrored routes around a tall chat panel, leaving room for the tilted stack', () => {
  const width = 1430
  for (const right of [true, false]) {
    const mirror = (x: number) => right ? x : width - x
    const hand = { x: mirror(1289), y: 750 }, tray = { x: mirror(192), y: 80 }
    const chat = { left: right ? 843 : width - 1233, right: right ? 1233 : width - 843, top: 376, bottom: 831 }
    const at = cardRoute(hand, tray, width, 900, chat)
    expect(at(0)).toEqual(hand)
    expect(at(1).x).toBeCloseTo(tray.x)
    expect(at(1).y).toBeCloseTo(tray.y)
    for (let i = 0; i <= 100; i++) {
      const p = at(i / 100), x = mirror(p.x)
      const size = Math.min(1, .4 + i / 22)
      expect(p.y + 54 * size <= chat.top || x - 65 * size >= 1233).toBe(true)
      expect(x + 60 * size).toBeLessThanOrEqual(width)
    }
  }
})
