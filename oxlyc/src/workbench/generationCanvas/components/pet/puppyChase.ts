import { petWalkTarget, type PetPoint } from './petPaths'
import { distance, PET_SIZE, type Garden } from './petStage'
import { petRoute } from './petVisitPath'
import { puppyRoute } from './puppyPaths'

type Round = { dog: PetPoint[]; girl: PetPoint[] }
type Chase = { rounds: Round[]; flight: PetPoint[] }

function straight(field: Garden, a: PetPoint, b: PetPoint) {
  const p = petWalkTarget(field.bounds, field.blocks, a, b)
  return p?.x === b.x && p.y === b.y
}

function run(field: Garden, from: PetPoint, to: PetPoint) {
  if (straight(field, from, to)) return [to]
  // Avoid repeated visibility searches when zoomed out over hundreds of cards.
  if (field.blocks.length <= 128) return petRoute(field, from, to)
}

function escape(field: Garden, girl: PetPoint, dog: PetPoint, angle: number, reach: number) {
  const b = field.bounds
  const candidates: { pup: PetPoint; friend: PetPoint; score: number }[] = []
  // The entire last arm's length must be empty so she never grabs through a card.
  // Use a fan rather than rerolling blocked targets, including on narrow boards.
  for (let i = 0; i < 12; i++) {
    const turn = angle + i * 2.4
    const dx = Math.cos(turn)
    const lead = (dx > 0 ? 1 : -1) * (31 * field.size / PET_SIZE + 31)
    const x = Math.max(b.left + Math.max(lead, 0), Math.min(b.right + Math.min(lead, 0), dog.x + reach * dx))
    const y = Math.max(b.top, Math.min(b.bottom, dog.y + reach * Math.sin(turn)))
    const pup = { x, y }
    const friend = { x: x - lead, y }
    const sprint = distance(dog, pup), chase = distance(girl, friend)
    if (sprint < 62 || chase < 52 || distance(girl, pup) < 75 || !straight(field, friend, pup)) continue
    const direct = straight(field, girl, friend)
    const score = Math.min(sprint, chase, 230) - Math.max(0, chase - 375) - (direct ? 0 : 150)
    candidates.push({ pup, friend, score })
    if (score === 230 && candidates.length >= 3) break
  }
  for (const { pup, friend } of candidates.sort((a, b) => b.score - a.score).slice(0, 3)) {
    const follow = run(field, girl, friend)
    if (!follow) continue
    const path = puppyRoute(field, dog, pup)
    if (path) return { dog: path, girl: follow }
  }
}

// Feet are the animation anchor. Cover a 30px radius around the rolling
// body for the entire segment between adjacent, equally timed samples.
function lob(field: Garden, start: PetPoint, home: PetPoint, lift: number) {
  const points = [start]
  for (let i = 1; i <= 24; i++) {
    const t = i / 24
    const next = i === 24 ? home : {
      x: start.x + (home.x - start.x) * t,
      y: start.y + (home.y - start.y) * t - 4 * lift * t * (1 - t),
    }
    const prev = points[i - 1]
    const left = Math.min(prev.x, next.x) - 30, right = Math.max(prev.x, next.x) + 30
    const top = Math.min(prev.y, next.y) - 60, bottom = Math.max(prev.y, next.y) + 10
    if (left < 0 || right > field.width || top < 0 || bottom > field.height ||
        field.raw.some(r => r.right > left && r.left < right && r.bottom > top && r.top < bottom)) return
    points.push(next)
  }
  return points
}

function lastDash(field: Garden, girl: PetPoint, dog: PetPoint, home: PetPoint) {
  const { bounds: b, blocks } = field
  const reach = 31 * field.size / PET_SIZE + 23
  const options: { pup: PetPoint; friend: PetPoint; cost: number }[] = []
  for (const sign of [1, -1]) {
    const room = (sign > 0 ? home.x - b.left : b.right - home.x) - reach
    if (room < 35) continue
    const spans = new Set([214, 148, 292, 110, 72, 39].map(span => Math.min(room, span)))
    const rows = new Set([0, -36, 36, -72, 72, -145, 145, -216, 216].map(dy => Math.max(b.top, Math.min(b.bottom, home.y + dy))))
    for (const span of spans) for (const y of rows) {
      // Ranran, her toe, the dog's paws and the cage face the same way.
      const pup = { x: home.x - sign * span, y }
      const friend = { x: pup.x - sign * reach, y }
      const left = Math.min(friend.x, pup.x), right = Math.max(friend.x, pup.x)
      if (left < b.left || right > b.right || blocks.some(r => y > r.top && y < r.bottom && left < r.right && right > r.left)) continue
      const sprint = distance(dog, pup), chase = distance(girl, friend)
      if (sprint < 52 || chase < 52 || distance(girl, pup) < 50) continue
      const cost = Math.max(0, Math.max(sprint, chase) - 375) * 2 + Math.max(0, 180 - Math.min(sprint, chase)) * 1.5 +
        (span < 145 ? 110 : 0) + Math.abs(span - 214) * .25 + Math.abs(y - home.y) * .3
      options.push({ pup, friend, cost })
    }
  }
  let attempts = 0
  for (const { pup, friend } of options.sort((a, b) => a.cost - b.cost)) {
    const lift = Math.min(105, 50 + Math.abs(pup.x - home.x) * .18)
    const flight = lob(field, pup, home, lift) ?? lob(field, pup, home, 50)
    if (!flight) continue
    const follow = run(field, girl, friend)
    const sprint = follow && puppyRoute(field, dog, pup)
    if (sprint && follow) return { round: { dog: sprint, girl: follow }, flight }
    if (++attempts === 4) break
  }
}

// Check every leg and the landing before either companion starts moving.
export function puppyChase(field: Garden, girl: PetPoint, dog: PetPoint, home: PetPoint, random = Math.random): Chase | undefined {
  const rounds: Round[] = []
  for (let i = 0; i < 2; i++) {
    const target = distance(girl, dog) > 470 ? girl : home
    const angle = distance(target, dog) > 460
      ? Math.atan2(target.y - dog.y, target.x - dog.x) + (random() - .5) * 1.2
      : random() * Math.PI * 2 + i * 2.4
    const round = escape(field, girl, dog, angle, 235 + 95 * random())
    if (!round) return
    rounds.push(round)
    dog = round.dog[round.dog.length - 1]
    girl = round.girl[round.girl.length - 1]
  }
  const last = lastDash(field, girl, dog, home)
  if (last) return { rounds: [...rounds, last.round], flight: last.flight }
}
