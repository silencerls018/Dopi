import { describe, expect, it } from 'vitest'
import { beginCanvasProjectOpening, nextCanvasLoadingStyle, useCanvasOpeningStore } from './canvasOpeningStore'

describe('canvas opening sessions', () => {
  it('covers all ten styles before starting another random round', () => {
    const round = Array.from({ length: 10 }, nextCanvasLoadingStyle)
    expect(new Set(round).size).toBe(10)
    const next = Array.from({ length: 10 }, nextCanvasLoadingStyle)
    expect(new Set(next).size).toBe(10)
    expect(next[0]).not.toBe(round[9])
  })
  it('an older async read cannot dismiss the next project loading screen', () => {
    const finishOld = beginCanvasProjectOpening('old')
    const finishNew = beginCanvasProjectOpening('new')
    finishOld()
    expect(useCanvasOpeningStore.getState().reading).toBe(true)
    expect(useCanvasOpeningStore.getState().projectId).toBe('new')
    finishNew()
    expect(useCanvasOpeningStore.getState().reading).toBe(false)
  })
  it('only defers the visual for cross-project opens and locks reading immediately', () => {
    const first = beginCanvasProjectOpening('one')
    expect(useCanvasOpeningStore.getState()).toMatchObject({ reading: true, deferProgress: false })
    first()
    const next = beginCanvasProjectOpening('two', 'one')
    expect(useCanvasOpeningStore.getState()).toMatchObject({ reading: true, deferProgress: true })
    next()
    const reopen = beginCanvasProjectOpening('two', null)
    expect(useCanvasOpeningStore.getState().deferProgress).toBe(false)
    reopen()
  })
})
