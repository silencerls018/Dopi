import { afterEach, describe, expect, it, vi } from 'vitest'
import { dialogBounds, dragDialogEdge, loadDialogSize, saveDialogSize } from './petDialogSize'

const box = { x: 100, y: 90, width: 410, height: 360 }

describe('floating assistant layout', () => {
  it('reserves margins without replacing a larger saved preference on a small canvas', () => {
    const saved = { width: 512, height: 670 }
    expect(dialogBounds(320, 200, saved, 390, { history: true })).toEqual({ width: 304, height: 184, maxHeight: 184 })
    expect(dialogBounds(1440, 960, saved, 390, { history: true })).toMatchObject(saved)
    expect(dialogBounds(4, 4, saved, 390, { history: true })).toEqual({ width: 0, height: 0, maxHeight: 0 })
  })

  it('keeps the other dimension automatic for a single-edge drag', () => {
    const { size } = dragDialogEdge(box, 'w', -20, 25, 900, 700, {}, { history: true })
    expect(size).toEqual({ width: 430 })
    expect(dialogBounds(900, 700, size, 390, { history: true })).toEqual({ width: 430, height: undefined, maxHeight: 532 })
    expect(dragDialogEdge(box, 's', 30, 45, 900, 700, {}, { history: true }).size).toEqual({ height: 405 })
  })

  it('keeps opposite corners fixed at the limits of the canvas', () => {
    expect(dragDialogEdge(box, 'nw', -999, -999, 900, 700, {}, { history: true })).toEqual({
      x: 8, y: 8, size: { width: 502, height: 442 },
    })
    expect(dragDialogEdge(box, 'se', 999, 999, 900, 700, {}, { history: true })).toEqual({
      x: 100, y: 90, size: { width: 792, height: 602 },
    })
    expect(dragDialogEdge(box, 'nw', 999, 999, 900, 700, {}, { history: true })).toEqual({
      x: 238, y: 210, size: { width: 272, height: 240 },
    })
  })

  it('lets an empty panel grow smoothly, reserving room for messages when the chat starts', () => {
    const { size } = dragDialogEdge({ ...box, height: 166 }, 's', 0, 10, 900, 700, {}, {})
    expect(size).toEqual({ height: 176 })
    expect(dialogBounds(900, 700, size, 390, { history: true }).height).toBe(240)
    expect(dialogBounds(900, 700, size, 390, {}).height).toBe(176)
  })

  it('only makes room for a selected skill when the draft has no space to spare', () => {
    const saved = { width: 272, height: 150 }
    expect(dialogBounds(900, 700, saved, 390, { skill: true }).height).toBe(184)
    expect(dialogBounds(900, 700, saved, 390, { skill: true, history: true }).height).toBe(240)
    expect(dialogBounds(900, 700, saved, 390, {}).height).toBe(150)
  })

  it('temporarily makes space for an attachment without losing the chosen dimensions', () => {
    const saved = { width: 350, height: 245 }
    const content = { history: true, attachment: true }
    expect(dialogBounds(900, 700, saved, 390, content).height).toBe(320)
    expect(dialogBounds(900, 700, saved, 390, { history: true })).toMatchObject(saved)
    expect(dialogBounds(900, 200, saved, 390, content).height).toBe(184)
  })
})

describe('floating assistant size preference', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('resets both axes and ignores malformed or out-of-range values', () => {
    const localStorage = new Map<string, string>()
    vi.stubGlobal('window', { localStorage: {
      getItem: (key: string) => localStorage.get(key),
      setItem: (key: string, value: string) => localStorage.set(key, value),
      removeItem: (key: string) => localStorage.delete(key),
    } })
    saveDialogSize({ width: 520, height: 176 })
    expect(loadDialogSize()).toEqual({ width: 520, height: 176 })
    saveDialogSize({ width: 520, height: -1 })
    expect(loadDialogSize()).toEqual({ width: 520 })
    localStorage.forEach((_, key) => localStorage.set(key, '{'))
    expect(loadDialogSize()).toEqual({})
    saveDialogSize({})
    expect(localStorage.size).toBe(0)
  })

  it('works even if the system blocks local storage', () => {
    vi.stubGlobal('window', { get localStorage() { throw new Error('blocked') } })
    expect(loadDialogSize()).toEqual({})
    expect(() => saveDialogSize({ width: 480 })).not.toThrow()
  })
})
