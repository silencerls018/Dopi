import { expect, it, vi } from 'vitest'
import { filmOffset, filmTimes } from '../cinematicPlasma'
import { phaseFor } from '../connectionFlow'
import { kittenPerches } from './kittenPerches'

// The outer app scale and the inner camera zoom are independent.
const app = 1.5
function screen(x: number, y: number, w: number, h: number) {
  const left = 80 + x * app, top = 36 + y * app
  const width = w * app, height = h * app
  return { left, top, width, height, right: left + width, bottom: top + height }
}

function surface(x: number, y: number, w: number, h: number, id?: string, busy = false) {
  return {
    dataset: { nodeId: id },
    getBoundingClientRect: vi.fn(() => screen(x, y, w, h)),
    closest: () => null,
    matches: (selector: string) => selector.includes('[data-node-id]') ? !!id : busy,
  }
}
type Surface = ReturnType<typeof surface>

function edgeLayer(art = 'classic', reverse = false, hidden = false, lightweight = false, rise = 0) {
  const path = {}
  const edge = {
    dataset: {
      edgeId: 'link',
      sourceX: reverse ? '610' : '0', sourceY: '100', sourceWidth: '90', sourceHeight: '80',
      targetX: reverse ? '0' : '610', targetY: String(100 + rise), targetWidth: '90', targetHeight: '80',
    },
    querySelector: (selector: string) => lightweight && selector.endsWith('-hit') ? null : path,
  }
  const zoom = app * .75
  return {
    dataset: { connectionStyle: art, rasterReady: 'true' },
    closest: () => hidden ? {} : null,
    getScreenCTM: vi.fn(() => ({ a: zoom, b: 0, c: 0, d: zoom, e: 80 + 35 * app, f: 36 + 20 * app })),
    querySelectorAll: () => [edge],
    raster: {} as HTMLCanvasElement,
    path,
  }
}

function canvas(cards: Surface[] = [], svg?: ReturnType<typeof edgeLayer>, tools: Surface[] = [], dialogs: Surface[] = []) {
  return {
    clientWidth: 700, clientHeight: 450,
    getBoundingClientRect: () => screen(0, 0, 700, 450),
    querySelector: (selector: string) => selector.startsWith('canvas[') ? svg?.raster : svg,
    querySelectorAll: (selector: string) => selector.includes('[data-puppy]') ? tools : cards,
    ownerDocument: { querySelectorAll: () => dialogs },
  } as unknown as HTMLElement
}

it('chooses a different safe claw strip under a shared title and leaves a landing below', () => {
  const card = surface(60, 110, 350, 230, 'card')
  const host = canvas([card, surface(60, 75, 110, 35)], undefined, [surface(370, 220, 80, 20)])
  const a = kittenPerches(host, 1, () => .05)
  const b = kittenPerches(host, 1, () => .95)
  expect(a.nodes[0].x).toBeGreaterThan(170 + 33)
  expect(b.nodes[0].x).toBeLessThan(370 - 33)
  expect(b.nodes[0].x).toBeGreaterThan(a.nodes[0].x)
  const { x, y, slide } = a.nodes[0]
  expect(y).toBe(110)
  expect(slide).toEqual({ x, y, bottom: 340 })
  expect(a.land({ x, y: 395 })).toEqual({ x, y: 395 })
})

it('allows a nap but no slide when a popup or the stage clips the lower paw', () => {
  const host = canvas([surface(70, 120, 170, 190, 'a'), surface(390, 120, 170, 300, 'b')],
    undefined, [], [surface(0, 321, 290, 85)])
  const { nodes } = kittenPerches(host)
  expect(nodes.map(n => n.id)).toEqual(['a', 'b'])
  expect(nodes.every(n => !n.slide)).toBe(true)
})

it('avoids an active card, a covered rim, a cropped rim, and cards narrower than the paws', () => {
  const host = canvas([
    surface(20, 100, 140, 100, 'busy', true), surface(200, 100, 140, 100, 'covered'),
    surface(200, 54, 140, 34), surface(390, 36, 110, 120, 'clipped'), surface(520, 100, 60, 100, 'tiny'),
  ])
  expect(kittenPerches(host).nodes).toEqual([])
  expect(kittenPerches(host, .75).nodes.map(n => n.id)).toEqual(['tiny'])
})

it('keeps floor positions clear of companions and reuses the same layout for nearby drops', () => {
  const puppy = surface(300, 195, 100, 70)
  const { floor, land } = kittenPerches(canvas([], undefined, [puppy]), 1, () => .5)
  expect(floor).toEqual({ x: 350, y: 185 })
  expect(land({ x: 300, y: 234 })).toEqual({ x: 263, y: 234 })
  expect(puppy.getBoundingClientRect).toHaveBeenCalledTimes(1)
  expect(kittenPerches(canvas([surface(0, 0, 700, 450)])).floor).toBeNull()
})

it('samples the shared SVG and raster coordinates at zoom, including reversed lightweight edges', () => {
  for (const reverse of [false, true]) {
    const svg = edgeLayer('classic', reverse, false, reverse)
    const { wires } = kittenPerches(canvas([], svg))
    expect(wires).toHaveLength(1)
    expect(wires[0].element).toBe(svg.path)
    expect(wires[0].angle).toBeCloseTo(0)
    expect(wires[0].x).toBeCloseTo(297.5)
    expect(wires[0].y).toBeCloseTo(125)
  }
})

it('uses the decorated flow contour and falls back to the straight hit path before raster readiness', () => {
  const svg = edgeLayer('crimson')
  expect(kittenPerches(canvas([], svg)).wires[0].y).toBeGreaterThan(126)
  svg.dataset.rasterReady = 'false'
  expect(kittenPerches(canvas([], svg)).wires[0].y).toBeCloseTo(125)
})

it('follows the film filament without a layout read and leaves ordinary plasma on its own contour', () => {
  const svg = edgeLayer('plasmaFilm')
  filmTimes.set(svg.raster, 2)
  const { wires } = kittenPerches(canvas([], svg))
  expect(wires[0].y).toBeCloseTo(125 + filmOffset(390, phaseFor('link'), .5, 2))
  filmTimes.set(svg.raster, 8)
  expect(wires[0].follow?.().y).toBeCloseTo(125 + filmOffset(390, phaseFor('link'), .5, 8))
  expect(svg.getScreenCTM).toHaveBeenCalledTimes(1)
  expect(kittenPerches(canvas([], edgeLayer('plasma'))).wires[0].follow).toBeUndefined()
})

it('moves along a tilted wire around controls and ignores hidden or fully obstructed wires', () => {
  const svg = edgeLayer('classic', false, false, false, 80)
  const { wires } = kittenPerches(canvas([], svg, [surface(282, 125, 30, 35)]))
  expect(Math.abs(wires[0].x - 297.5)).toBeGreaterThan(48)
  expect(wires[0].angle).toBeGreaterThan(0)
  expect(kittenPerches(canvas([], edgeLayer('classic', false, true))).wires).toEqual([])
  expect(kittenPerches(canvas([surface(0, 0, 700, 450)], svg)).wires).toEqual([])
})
