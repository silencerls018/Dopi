import { afterEach, describe, expect, it, vi } from 'vitest'
import { createStarfieldRenderer, selectTwinklingStars, starTwinkleStrength } from './canvasStarfieldRenderer'

function context() {
  return {
    createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    putImageData: vi.fn(), createRadialGradient: () => ({ addColorStop: vi.fn() }),
    fillRect: vi.fn(), save: vi.fn(), restore: vi.fn(), translate: vi.fn(), rotate: vi.fn(),
    drawImage: vi.fn(), beginPath: vi.fn(), arc: vi.fn(), fill: vi.fn(), globalAlpha: 1,
  }
}
afterEach(() => vi.unstubAllGlobals())
describe('depth starfield renderer', () => {
  it('selects twenty percent of the current viewport with stable ranking', () => {
    const seeds = Array.from({ length: 85 }, (_, i) => i * 8)
    const selected = selectTwinklingStars(seeds)
    expect(selected.size).toBe(17)
    expect(selectTwinklingStars([...seeds].reverse())).toEqual(selected)
    expect(selectTwinklingStars([]).size).toBe(0)
  })
  it('breathes visibly between 25 and 100 percent, slowly and out of phase', () => {
    expect(starTwinkleStrength(8, 1000)).not.toBe(starTwinkleStrength(16, 1000))
    for (let seed = 0; seed < 80; seed++) for (let time = 0; time < 15000; time += 67) {
      const value = starTwinkleStrength(seed, time)
      expect(value).toBeGreaterThanOrEqual(.25)
      expect(value).toBeLessThanOrEqual(1)
      expect(Math.abs(value - starTwinkleStrength(seed, time + 67))).toBeLessThan(.04)
    }
    expect(starTwinkleStrength(0, 0)).toBeCloseTo(starTwinkleStrength(0, 5000))
    expect(starTwinkleStrength(0, 1250)).toBeCloseTo(1)
    expect(starTwinkleStrength(0, 3750)).toBeCloseTo(.25)
  })
  it('chooses clearly visible stars rather than barely visible subpixel points', () => {
    expect([...selectTwinklingStars([1, 2, 3, 4, 5], new Map([[1, .1], [2, .2], [3, 1], [4, .05], [5, .3]]))]).toEqual([3])
  })
  it('animates the cached twinkle layer without redrawing fog or reallocating textures', () => {
    const createElement = vi.fn(() => ({ getContext: () => context() }))
    vi.stubGlobal('document', { createElement })
    const render = createStarfieldRenderer(true)
    const base = context(), overlay = context()
    render(base as unknown as CanvasRenderingContext2D, 1200, 800, 1, { x: 600, y: 400 })
    const fogDraws = base.drawImage.mock.calls.length
    render.drawTwinkle(overlay as unknown as CanvasRenderingContext2D, 1000)
    render.drawTwinkle(overlay as unknown as CanvasRenderingContext2D, 4000)
    expect(overlay.arc).toHaveBeenCalled()
    expect(overlay.rotate).not.toHaveBeenCalled()
    expect(base.drawImage.mock.calls).toHaveLength(fogDraws)
    expect(createElement).toHaveBeenCalledTimes(23)
  })
  it('does not leave static copies underneath breathing stars and keeps them visible with reduced motion', () => {
    vi.stubGlobal('document', { createElement: () => ({ getContext: () => context() }) })
    const render = createStarfieldRenderer(false)
    const base = context(), overlay = context()
    render(base as unknown as CanvasRenderingContext2D, 1200, 800, 1, { x: 600, y: 400 })
    render.drawTwinkle(overlay as unknown as CanvasRenderingContext2D, null)
    const staticPoints = new Set(base.arc.mock.calls.map(([x, y]) => `${x},${y}`))
    expect(overlay.arc.mock.calls.length).toBeGreaterThan(0)
    for (const [x, y] of overlay.arc.mock.calls) expect(staticPoints.has(`${x},${y}`)).toBe(false)
    const visibleStatic = base.arc.mock.calls.filter(([x, y]) => x >= 0 && x <= 1200 && y >= 0 && y <= 800).length
    expect(overlay.arc.mock.calls.length).toBe(Math.round((visibleStatic + overlay.arc.mock.calls.length) * .2))
  })
  it('caches fog textures and responds to pan and zoom without creating new canvases', () => {
    const createElement = vi.fn(() => ({ getContext: () => context() }))
    vi.stubGlobal('document', { createElement })
    const render = createStarfieldRenderer(true)
    expect(createElement).toHaveBeenCalledTimes(23)
    const ctx = context()
    const draw = (zoom: number, x: number) => {
      ctx.arc.mockClear()
      render(ctx as unknown as CanvasRenderingContext2D, 1200, 800, zoom, { x, y: 400 })
      return JSON.stringify(ctx.arc.mock.calls)
    }
    const original = draw(1, 600)
    expect(ctx.rotate).toHaveBeenCalled()
    expect(draw(1, 750)).not.toBe(original)
    expect(draw(1.5, 600)).not.toBe(original)
    expect(draw(1, 600)).toBe(original)
    expect(createElement).toHaveBeenCalledTimes(23)
  })
  it('creates no fog textures for the starfield-only mode', () => {
    const createElement = vi.fn(() => ({ getContext: () => context() }))
    vi.stubGlobal('document', { createElement })
    const render = createStarfieldRenderer(false)
    const ctx = context()
    render(ctx as unknown as CanvasRenderingContext2D, 800, 600, 1, { x: 400, y: 300 })
    expect(createElement).toHaveBeenCalledTimes(1)
    expect(ctx.arc).toHaveBeenCalled()
    expect(ctx.rotate).not.toHaveBeenCalled()
  })
})
