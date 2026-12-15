import { afterEach, expect, it, vi } from 'vitest'
import { officialBotViewBounds } from './officialBotViewBounds'

function surface(left: number, top: number, right: number, bottom: number, visible = true) {
  return {
    checkVisibility: () => visible,
    closest: () => null,
    contains: () => false,
    getBoundingClientRect: () => ({ left, top, right, bottom, width: right - left, height: bottom - top }),
  } as unknown as HTMLElement
}

function viewport(overlays: HTMLElement[], hidden = false) {
  vi.stubGlobal('window', { innerWidth: 1280, innerHeight: 800 })
  vi.stubGlobal('document', { hidden, querySelectorAll: () => overlays })
}

afterEach(() => vi.unstubAllGlobals())

it('fits the BOT view inside its workspace, preserving the DOPI rail and title bar', () => {
  const host = surface(60.6, 32.4, 1500, 999)
  viewport([surface(0, 100, 60, 120), surface(600, 300, 800, 500, false)])
  expect(officialBotViewBounds(host)).toEqual({ x: 61, y: 33, width: 1219, height: 767 })
})

it('yields to an overlapping DOPI dialog, then restores the view after it closes', () => {
  const host = surface(60, 32, 1280, 800)
  const overlays = [surface(500, 300, 800, 600)]
  viewport(overlays)
  expect(officialBotViewBounds(host)).toBeNull()
  overlays.pop()
  expect(officialBotViewBounds(host)?.width).toBe(1220)
})

it('hides inactive and offscreen workspaces and preserves bounds while the window is occluded', () => {
  viewport([])
  expect(officialBotViewBounds(surface(60, 32, 1280, 800, false))).toBeNull()
  expect(officialBotViewBounds(surface(1280, 32, 1600, 800))).toBeNull()
  viewport([], true)
  expect(officialBotViewBounds(surface(60, 32, 1280, 800))).toEqual({ x: 60, y: 32, width: 1220, height: 768 })
})
