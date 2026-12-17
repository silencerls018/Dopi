import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { connectionPalette, paintConnectionArt, paintConnectionStrand } from './connectionArt'
import { FLORAL_STYLES, TECH_STYLES, revealProgress } from './connectionThemes'
import { composition } from './connectionComposition'
import { filmOffset, paintStrike } from './cinematicPlasma'
import { buildFlowTrack, onscreenTracks, type FlowCurve } from './connectionFlow'

// Record drawing operations without requiring a native graphics backend in CI.
function record() {
  const lines: number[][] = [], fills: number[] = [], strokes: number[] = []
  const stack: number[] = []
  const point = (...args: number[]) => { lines.push(args) }
  const context = {
    globalAlpha: 1,
    createLinearGradient: () => ({ addColorStop() {} }),
    createRadialGradient: () => ({ addColorStop() {} }),
    ellipse: point, bezierCurveTo: point, rect: point, clip() {}, setLineDash() {},
    lineTo: point, moveTo: point, quadraticCurveTo: point, fillRect: point, arc: point,
    translate: point, rotate: point, scale: point,
    save() { stack.push(context.globalAlpha) },
    restore() { context.globalAlpha = stack.pop()! },
    beginPath() {}, closePath() {},
    fill() { fills.push(context.globalAlpha) },
    stroke() { strokes.push(context.globalAlpha) },
  }
  return { ctx: context as unknown as CanvasRenderingContext2D, lines, fills, strokes }
}
const view = { x: 0, y: 0, zoom: 1, width: 800, height: 600 }
const edge = (curve: FlowCurve) => buildFlowTrack({ id: 'wire', curve, active: false, incident: false })
const curve = { startX: 10, startY: 200, endX: 720, endY: 240, bend: 140 }

describe('illustrated connections', () => {
  beforeEach(() => { vi.stubGlobal('Path2D', class {}) })
  afterEach(() => { vi.unstubAllGlobals() })
  const themes = [...FLORAL_STYLES, ...TECH_STYLES]
  it('animates both film connections on the same channel with reproducible stills', () => {
    const track = edge(curve)
    const still = (time: number, dark: boolean) => {
      const pen = record()
      paintConnectionArt(pen.ctx, onscreenTracks([track], view), 1, connectionPalette('plasmaFilm', dark), time)
      return pen.lines
    }
    for (const dark of [true, false]) {
      const pen = record()
      paintConnectionStrand(pen.ctx, track.points, 'plasmaFilm', dark, 5, .82, 1, track.id)
      expect(still(0, dark)).toEqual(still(0, dark))
      expect(still(5.12, dark)).not.toEqual(pen.lines)
      expect(still(5, dark)).toEqual(pen.lines)
      expect(pen.lines.flat().every(Number.isFinite)).toBe(true)
    }
    const sample = (time: number) => Array.from({ length: 256 }, (_, i) => filmOffset(track.length, track.phase, i / 255, time))
    for (const time of [0, .18, 1.27, 90, 60000]) {
      const offsets = sample(time)
      expect(offsets[0]).toBeCloseTo(0)
      expect(offsets.at(-1)).toBeCloseTo(0)
      expect(Math.max(...offsets.map(Math.abs))).toBeLessThanOrEqual(11)
      const next = sample(time + .2)
      expect(offsets.filter((y, i) => Math.abs(y - next[i]) > 1).length).toBeGreaterThan(80)
    }
  })

  it('keeps the filament moving on dense canvases and at overview zoom', () => {
    const tracks = Array.from({ length: 80 }, (_, i) => buildFlowTrack({ id: String(i), curve, active: false, incident: false }))
    for (const zoom of [.3, 1]) {
      const draw = (time: number) => {
        const pen = record()
        paintConnectionArt(pen.ctx, onscreenTracks(tracks, { ...view, zoom }), zoom, connectionPalette('plasmaFilm', true), time)
        expect(pen.strokes).toHaveLength(2 * tracks.length)
        return pen.lines
      }
      expect(draw(.1)).not.toEqual(draw(.4))
    }
  })

  it('re-strikes along a changing path while keeping both contacts fixed', () => {
    const path = (time: number) => {
      const pen = record()
      paintStrike(pen.ctx, { x: 5, y: 16 }, { x: 72, y: 30 }, .7, true, .8, time)
      expect(pen.lines).toContainEqual([5, 16])
      expect(pen.lines).toContainEqual([72, 30])
      return pen.lines
    }
    expect(path(0)).not.toEqual(path(.1))
  })

  it('bounds branches even on huge or reversed arcs, and ignores a zero-length contact', () => {
    for (const endX of [10, 19, 80, 500, -1e7, 1e7]) {
      const { ctx, lines, strokes } = record()
      paintStrike(ctx, { x: 10, y: 23 }, { x: endX, y: 23 }, .81, false, .75)
      if (endX === 10) expect(lines).toHaveLength(0)
      else expect(strokes.length).toBeGreaterThan(5)
      expect(lines.length).toBeLessThan(1500)
      expect(lines.flat().every(Number.isFinite)).toBe(true)
      expect(strokes.every(alpha => alpha >= 0 && alpha <= 1)).toBe(true)
      expect(ctx.globalAlpha).toBe(1)
    }
  })

  it('gives adjacent wires distinct stable compositions with room around the ports', () => {
    const offsets = ['wire-0', 'wire-1', 'wire-2'].map(id => {
      const { phase } = buildFlowTrack({ id, curve, incident: false, active: false })
      const layout = composition(phase, 700, 650)
      expect(layout.seed(0)).toBe(composition(phase, 200, 200).seed(0))
      expect(layout.focal).toBeCloseTo(composition(phase, 350, 325).focal * 2)
      expect(layout.focal).toBeGreaterThanOrEqual(700 * .29)
      expect(layout.focal).toBeLessThanOrEqual(700 * .71)
      expect(composition(phase, 40, 39).focal).toBe(20)
      expect(composition(phase, 700, 10).room).toBe(0)
      return layout.focal
    })
    expect(new Set(offsets).size).toBe(3)
  })

  it.each(themes)('keeps both %s ports pinned and all stroke samples in reach of the hit path', art => {
    for (const [endX, endY] of [[0, 580], [710, 200], [-750, 110]]) {
      const edge = { id: 'link', curve: { ...curve, endX, endY }, incident: false, active: false }
      const original = buildFlowTrack(edge), styled = buildFlowTrack(edge, art)
      const last = styled.points.at(-1)!
      expect(styled.points[0]).toEqual(original.points[0])
      expect(last.x).toBeCloseTo(endX)
      expect(last.y).toBeCloseTo(endY)
      const deltas = styled.points.map((p, i) => Math.hypot(p.x - original.points[i].x, p.y - original.points[i].y))
      expect(Math.max(...deltas)).toBeLessThan(9)
    }
  })

  it.each(['ribbon', 'aurora', 'ink', 'stars', 'weave', ...themes] as const)('keeps %s bounded on extreme and overlapping curves', art => {
    for (const [endX, endY] of [[10, 200], [10, 500], [-1000000, 220], [1000000, 270]]) {
      const { ctx, lines } = record()
      const tracks = onscreenTracks([edge({ ...curve, endX, endY })], view)
      paintConnectionArt(ctx, tracks, 1, connectionPalette(art, true), 1.5)
      expect(lines.length).toBeGreaterThan(0)
      expect(lines.length).toBeLessThan(1200)
      expect(lines.flat().every(Number.isFinite)).toBe(true)
      expect(ctx.globalAlpha).toBe(1)
    }
  })

  it.each(themes)('shows the thread immediately and reveals the same %s details on either kind of link', art => {
    const track = edge(curve)
    for (const dark of [false, true]) {
      for (const age of [0, 249, 251, 530, 800]) {
        const ordinary = record(), movable = record()
        const progress = revealProgress(age, 250)
        paintConnectionArt(ordinary.ctx, onscreenTracks([track], view), 1, connectionPalette(art, dark), 0, () => progress)
        paintConnectionStrand(movable.ctx, track.points, art, dark, 0, .82, progress, track.id)
        for (const result of [ordinary, movable]) {
          expect(result.strokes.length).toBeGreaterThanOrEqual(2)
          expect(result.lines.flat().every(Number.isFinite)).toBe(true)
          if (age < 250) expect(result.fills).toHaveLength(0)
          if (age >= 800) expect(result.fills.length).toBeGreaterThan(0)
        }
        expect(ordinary.fills.length).toBe(movable.fills.length)
      }
    }
  })

  it('keeps the selected ribbon detailed when the rest of a crowded canvas simplifies', () => {
    const { ctx, fills, strokes } = record()
    const track = edge(curve)
    const tracks = Array.from({ length: 100 }, (_, i) => ({ ...track, active: i === 0 }))
    paintConnectionArt(ctx, onscreenTracks(tracks, view), 1, connectionPalette('ribbon', false), 0)
    expect(fills).toHaveLength(1)
    expect(strokes.at(-1)).toBeLessThan(.3)
    expect(strokes.length).toBeLessThan(110)
  })

  it('animates folds while keeping the start and end attached', () => {
    const track = edge(curve)
    const draw = (elapsed: number) => {
      const { ctx, lines } = record()
      paintConnectionArt(ctx, onscreenTracks([track], view), 1, connectionPalette('ribbon', true), elapsed)
      return lines
    }
    const a = draw(0), b = draw(1)
    expect(a).not.toEqual(b)
    expect(a[0]).toEqual([curve.startX, curve.startY])
    expect(a.at(-1)).toEqual(b.at(-1))
    expect(a).toEqual(draw(0))
  })
})
