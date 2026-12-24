import { describe, expect, it, vi } from 'vitest'
import { flowFrame, measureStrand } from './connectionFlowPath'
import { paintArtFlow } from './connectionMotion'

const light = {
  sprite: {} as HTMLCanvasElement, tint: '#468', core: '#fff', rim: '#234', transparent: '#4680', mid: '#4687',
}
const horizontal = (length: number) => measureStrand([{ x: 0, y: 0 }, { x: length, y: 0 }], .5)
const detail = { start: 0, end: 325, size: 1, intensity: 1, simple: false }

describe('artistic connection motion', () => {
  it('orients the brush along a reversed curve and smooths turns across segment boundaries', () => {
    const path = measureStrand([{ x: 10, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 15 }], .25)
    expect(path.length).toBe(25)
    expect(flowFrame(path, 0, 2)).toMatchObject({ tx: -1, ty: 0 })
    const turn = flowFrame(path, 10, 2)
    expect(turn.tx).toBeCloseTo(-Math.SQRT1_2)
    expect(turn.ty).toBeCloseTo(Math.SQRT1_2)
    expect(flowFrame(path, 25, 2)).toMatchObject({ tx: 0, ty: 1 })
  })

  it('draws only the visible fish on a long wire and skips collapsed wires', () => {
    const transform = vi.fn()
    const noop = () => {}
    const ctx = { transform, save: noop, restore: noop, beginPath: noop, moveTo: noop, translate: noop, rotate: noop,
      bezierCurveTo: noop, quadraticCurveTo: noop, fill: noop, stroke: noop } as unknown as CanvasRenderingContext2D
    const view = { ...detail, simple: true, start: 325_000, end: 325_325 }
    paintArtFlow(ctx, horizontal(975_000), 'koi', light, 0, view)
    paintArtFlow(ctx, horizontal(0), 'koi', light, 0, detail)
    expect(transform).toHaveBeenCalledTimes(1)
    expect(transform.mock.calls[0]).toEqual([1, 0, -0, 1, 325_162.5, 0])
  })

  it('keeps individual fireflies continuous as they drift near the ends of the swarm', () => {
    const path = horizontal(325)
    const previous: number[] = []
    let jumps = 0
    for (let frame = 0; frame < 110; frame++) {
      let index = 0
      const ctx = { drawImage: (_sprite: unknown, x: number) => {
        if (Math.abs(x - previous[index]) > 3) jumps++
        previous[index++] = x
      }, beginPath() {}, moveTo() {}, quadraticCurveTo() {}, fill() {} } as unknown as CanvasRenderingContext2D
      paintArtFlow(ctx, path, 'fireflies', light, frame / 60, detail)
    }
    expect(previous.length).toBeGreaterThan(5)
    expect(jumps).toBe(0)
  })
})
