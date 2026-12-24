import { afterEach, expect, it, vi } from 'vitest'
import { bubbleOffset, measureGarden, PET_SIZE } from './petStage'
import { puppyHome } from './puppyPaths'
import { puppyChase } from './puppyChase'
import { fetchTrip } from './puppyGames'

afterEach(() => { vi.restoreAllMocks() })

function host(width: number, height: number) {
  return {
    clientWidth: width, clientHeight: height,
    getBoundingClientRect: () => ({ width, height, left: 0, top: 0, right: width, bottom: height }),
    querySelectorAll: () => [],
  } as unknown as HTMLElement
}

it('fits a large portrait in a narrow window and restores the requested footprint when it fits', () => {
  const preferred = PET_SIZE * 3
  const small = measureGarden(host(255, 520), preferred)
  expect(small.size).toBe(Math.round(2.4 * PET_SIZE))
  expect(small.bounds.left).toBeGreaterThan(small.size / 2)
  expect(small.bounds.right + small.size / 2).toBeLessThan(small.width)
  const full = measureGarden(host(1440, 900), preferred)
  expect(full.size).toBe(preferred)
  expect(bubbleOffset(full, full.home!)!.y).toBeLessThan(-preferred)
  expect(Math.abs(puppyHome(full)!.x - full.home!.x) - full.size / 2).toBeGreaterThan(71)
})

it.each([1, 1.5, 2, 3])('keeps the ball and last stride at the scaled hand and foot at %s×', scale => {
  const field = measureGarden(host(1440, 900), Math.round(PET_SIZE * scale))
  const girl = field.home!, dog = puppyHome(field)!
  const { rounds } = puppyChase(field, girl, dog, dog, () => .3)!
  const last = rounds.at(-1)!
  expect(Math.abs(last.girl.at(-1)!.x - last.dog.at(-1)!.x)).toBeCloseTo(31 * scale + 23)
  vi.spyOn(Math, 'random').mockReturnValue(.45)
  const ball = fetchTrip(field, dog, girl, 'stroke')!.samples[0]
  expect(Math.abs(ball.x - girl.x)).toBeCloseTo(31 * scale)
  expect(girl.y - ball.y).toBeCloseTo(48 * scale)
})
