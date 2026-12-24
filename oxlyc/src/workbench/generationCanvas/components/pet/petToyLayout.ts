import type { Plaything } from './petPlaythings'
import { petWalkTarget, type PetPoint, type PetRect } from './petPaths'
import { distance, PET_SIZE, type Garden } from './petStage'
import { toyFlight, type ToySample } from './petToyMotion'

export type ToyTrip = {
  item: Plaything
  duration: number
  samples: ToySample[]
  end: PetPoint
  fetch: PetPoint
  left: boolean
  kick: boolean
}

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max))

// Include each interpolated segment, not just its two tips. The padding
// encloses rotating corners, squashed rubber, and the white outline.
function clear(samples: ToySample[], obstacles: readonly PetRect[]) {
  for (let i = 1; i < samples.length; i++) {
    const a = samples[i - 1], b = samples[i]
    const left = Math.min(a.x, b.x) - 25, right = Math.max(a.x, b.x) + 25
    const top = Math.min(a.y, b.y) - 25, bottom = Math.max(a.y, b.y) + 25
    if (obstacles.some(r => right > r.left && left < r.right && bottom > r.top && top < r.bottom)) return false
  }
  return true
}

export function toyTrip(field: Garden, feet: PetPoint, end: PetPoint, item: Plaything): ToyTrip | undefined {
  const { bounds, blocks, raw, home, width, height } = field
  const left = end.x < feet.x, dir = left ? -1 : 1
  const length = distance(feet, end)
  if (end.x < 32 || end.x > width - 32 || end.y < 56 || end.y > height - 34 ||
      length < 103 || Math.abs(end.x - feet.x) < 56) return
  // Don't bury her mail, flowers, or keepsakes under the pile.
  if (home && Math.abs(home.x - end.x) < 114 && Math.abs(home.y - end.y) < 103) return
  const fetch = { x: end.x - dir * 13, y: end.y + 13 }
  if (fetch.x < bounds.left || fetch.x > bounds.right || fetch.y < bounds.top || fetch.y > bounds.bottom) return
  const landing = petWalkTarget(bounds, blocks, feet, fetch)
  if (!landing || distance(landing, fetch) > .01) return
  const kick = item === 'ball' || item === 'yarn'
  const scale = field.size / PET_SIZE
  const start = { x: feet.x + dir * (kick ? 31 : 37) * scale, y: feet.y - (kick ? 22 : 46) * scale }
  const duration = Math.round(clamp(660 + length * 1.9 + (item === 'plane' ? 130 : 0), 840, 1540))
  const samples = toyFlight(item, start, end, duration)
  if (!clear(samples, raw)) return
  return { item, duration, samples, end, fetch, left, kick }
}

// Land one arm's length short. Both the run and the extra step to the
// toy must be clear, otherwise she goes straight to the pickup.
export function stumbleSpot(field: Garden, origin: PetPoint, trip: ToyTrip) {
  const spot = { x: trip.end.x + (trip.left ? 66 : -66), y: trip.fetch.y }
  if (distance(origin, spot) < 72) return
  const canReach = (a: PetPoint, b: PetPoint) => {
    const landing = petWalkTarget(field.bounds, field.blocks, a, b)
    return !!landing && distance(landing, b) < .01
  }
  if (canReach(origin, spot) && canReach(spot, trip.fetch)) return spot
}

// A bounded fan of possible throws. All layout reads were taken by measureGarden.
// No per-frame hit tests. Even the return trip uses the same cleared corridor.
export function planScatter(field: Garden, feet: PetPoint, items: readonly Plaything[], random = Math.random) {
  const { bounds, width, height } = field
  const trips: ToyTrip[] = []
  if (width < 220 || height < 186 || bounds.right < bounds.left || bounds.top > bounds.bottom) return trips
  const first = random() * 2 * Math.PI
  const reach = Math.min(490, Math.max(width, height) * .68)
  for (let i = 0; i < 44 && trips.length < items.length; i++) {
    const angle = first + i * 2.39996
    // Alternate short lobs and long throws, so the fan can reach beyond
    // the flower bed even on a compact screen.
    const length = Math.min(reach, Math.max(155, reach * .38) + reach * (.3 * (i % 2) + .3 * random()))
    const end = {
      x: clamp(feet.x + length * Math.cos(angle), bounds.left + 15, bounds.right - 15),
      y: clamp(feet.y - 20 + length * .68 * Math.sin(angle), bounds.top, bounds.bottom - 26),
    }
    if (trips.some(trip => distance(trip.end, end) < 76)) continue
    const next = toyTrip(field, feet, end, items[trips.length])
    if (next) trips.push(next)
  }
  return trips
}
