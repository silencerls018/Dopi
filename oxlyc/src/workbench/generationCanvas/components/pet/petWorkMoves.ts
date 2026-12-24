import { petLanding, type PetPoint } from './petPaths'
import { createShuffleBag } from './petShuffle'
import { roamTarget } from './petRoam'
import { distance, type Garden } from './petStage'
import type { Beat } from './petStories'
import { petRoute } from './petVisitPath'
import type { PetWorkCue, PetWorkPhase } from './petWork'
import type { WorkAction } from './petWardrobe'

const conversation: Beat[][] = [
  [{ pose: 'idle', ms: 3000 }, { pose: 'blink', ms: 135 }, { pose: 'wink', ms: 2900 }],
  [{ pose: 'print', ms: 3000 }, { pose: 'think', ms: 3000 }],
  [{ pose: 'nose', ms: 2900 }, { pose: 'blink', ms: 130 }, { pose: 'idle', ms: 3000 }],
]

// Each new action has a matching classic pose for the first decode or if
// its texture is unavailable. The work label always comes from the receipt.
type Action = Exclude<WorkAction, 'walk' | 'stride'>
type WorkBeat = Beat & { action?: Action }
const classic: Record<Action, Beat['pose']> = {
  ponder: 'think', spark: 'imagine', search: 'examine', read: 'study',
  type: 'draw', typeFast: 'print', create: 'camera', show: 'sketchShow',
  sort: 'print', tune: 'study', ask: 'ask', oops: 'pout', gift: 'proud', happy: 'beam',
}
type Scene = [Action, number, Beat['effect']?][]
// Each beat selects a complete illustration. Keep the hands and props
// registered while the separate accent plays, then advance the routine.
const scenes = {
  daydream: [['ponder', 2900], ['spark', 2100], ['ponder', 2500]],
  idea: [['read', 2650], ['ponder', 2750], ['spark', 2200]],
  brainstorm: [['ponder', 2600], ['typeFast', 2100], ['spark', 2200]],
  sketch: [['ponder', 2450], ['create', 2900], ['spark', 2200]],
  inspect: [['search', 2600], ['read', 2900], ['search', 2350]],
  compare: [['read', 2700], ['search', 2350], ['read', 2650]],
  notes: [['read', 2800], ['type', 2300], ['read', 2500]],
  review: [['search', 2400], ['ponder', 2600], ['read', 2850]],
  draft: [['type', 2550], ['typeFast', 1950], ['ponder', 2500]],
  sprint: [['typeFast', 2100], ['type', 2550], ['spark', 2100]],
  rewrite: [['type', 2400], ['read', 2800], ['typeFast', 2100]],
  polish: [['ponder', 2600], ['type', 2450], ['spark', 2100]],
  arrange: [['sort', 2700], ['tune', 2250], ['search', 2450]],
  pair: [['sort', 2400], ['ponder', 2700], ['tune', 2450]],
  adjust: [['search', 2650], ['sort', 2600], ['tune', 2250]],
  plan: [['read', 2750], ['sort', 2600], ['type', 2400]],
  compose: [['create', 2850], ['show', 2250], ['create', 2650]],
  direct: [['sort', 2000], ['tune', 1900], ['create', 2200], ['show', 2000]],
  palette: [['create', 2850], ['ponder', 2600], ['show', 2300]],
  frame: [['search', 2400], ['create', 2900], ['show', 2450]],
  ask: [['ask', 3000], ['read', 3000]],
  listen: [['ponder', 3000], ['ask', 3000]],
  deliver: [['gift', 3000], ['happy', 3000, 'stars']],
  help: [['oops', 3000], ['ask', 3000]],
} satisfies Record<string, Scene>

// Shuffle whole routines, never individual beats. One visit to each family
// per five draws keeps the sorting props in rotation across tasks.
const busyGroups = [
  ['daydream', 'idea', 'brainstorm', 'sketch'],
  ['inspect', 'compare', 'notes', 'review'],
  ['draft', 'sprint', 'rewrite', 'polish'],
  ['arrange', 'pair', 'adjust', 'plan'],
  ['compose', 'direct', 'palette', 'frame'],
] as const satisfies readonly (readonly (keyof typeof scenes)[])[]

const still: Record<Exclude<PetWorkPhase, 'idle'>, Action> = {
  thinking: 'ponder', reading: 'search', writing: 'type', working: 'sort',
  creating: 'create', waiting: 'ask', done: 'gift', error: 'oops',
}
const stillCue: Partial<Record<PetWorkCue, Action>> = {
  models: 'read', assets: 'read', attachment: 'read', skill: 'read', script: 'read', count: 'read',
  prompt: 'type', camera: 'search', blocking: 'sort', videoNode: 'sort', group: 'read',
  control: 'search', edit: 'search', scenes: 'read', remove: 'search',
}

export function workSequence(name: keyof typeof scenes, extraMs = 0): WorkBeat[] {
  const scene: Scene = scenes[name]
  return scene.map(([action, ms, effect]) => ({ pose: classic[action], action, ms: ms + extraMs, effect }))
}

export function createWorkMoves(random = Math.random) {
  const groups = busyGroups.map(group => createShuffleBag<keyof typeof scenes>(group, random))
  const nextGroup = createShuffleBag(groups, random)
  const scriptScene = createShuffleBag(['idea', 'review', 'notes', 'pair', 'plan', 'compare'] as const, random)
  function busyScene() {
    const nextRoutine = nextGroup()
    return nextRoutine()
  }
  return (phase: PetWorkPhase, round: number, reduced: boolean, cue?: PetWorkCue): WorkBeat[] => {
    if (phase === 'idle') return reduced ? [conversation[0][0]] : conversation[round % conversation.length]
    if (reduced) {
      const action = (cue && stillCue[cue]) ?? still[phase]
      return [{ action, pose: classic[action], ms: 0 }]
    }
    // Waiting, success and failure are signals to the user. They never enter
    // the busy pool or consume a turn in it.
    const scene = phase === 'waiting' ? (round % 2 ? 'listen' : 'ask')
      : phase === 'done' ? 'deliver' : phase === 'error' ? 'help' : cue === 'script' ? scriptScene() : busyScene()
    return workSequence(scene, cue === 'script' ? 650 : 0)
  }
}

// Keep a stroll short enough to finish the current step on a state change.
// Trimming a known clear leg preserves clearance even in a narrow aisle.
export function workDestination(field: Garden, feet: PetPoint, round: number, roll: number) {
  const target = roamTarget(field, feet, round, roll)
  if (!target) return
  const scale = Math.min(1, (80 + 44 * roll) / distance(feet, target))
  return { x: feet.x + (target.x - feet.x) * scale, y: feet.y + (target.y - feet.y) * scale }
}

/** Aim beside the pointer once, never chase it. Prefer the side with room
 * for the choices, but don't pull the character far away on small screens. */
export function knockPath(field: Garden, feet: PetPoint, pointer: PetPoint) {
  const { width, height, bounds } = field
  if (!(pointer.x >= 0 && pointer.x <= width && pointer.y >= 0 && pointer.y <= height)) return []
  const radius = field.size / 2
  const clearance = radius + 9, reach = radius + 27
  const center = { x: pointer.x, y: pointer.y + radius }
  const blocks = [...field.blocks, {
    left: center.x - clearance, right: center.x + clearance, top: center.y - clearance, bottom: center.y + clearance,
  }]
  const room = { ...bounds, left: 178, right: width - 178, top: Math.max(214, bounds.top) }
  const inward = pointer.x < width / 2 ? 1 : -1
  const goals: { point: PetPoint; score: number }[] = []
  for (const area of [room, bounds]) {
    for (const side of [inward, -inward]) {
      const point = petLanding(area, blocks, { x: center.x + side * reach, y: center.y })
      if (!point || goals.some(g => distance(g.point, point) < 1)) continue
      const gap = distance(center, point)
      // Keep the reaching hand level with the pointer when both sides fit.
      const score = Math.abs(gap - reach) + Math.abs(point.y - center.y) * .3 + (area === room ? 0 : 48)
      if (gap <= 264) goals.push({ point, score })
    }
  }
  for (const { point } of goals.sort((a, b) => a.score - b.score)) {
    const route = petRoute(field, feet, point)
    if (!route) continue
    const legs = route.map((end, i) => ({ end, length: distance(route[i - 1] ?? feet, end) }))
    const travel = legs.reduce((n, leg) => n + leg.length, 0)
    if (travel < 2) return []
    // One time budget for the whole dash, including turns around cards.
    const budget = Math.min(1220, Math.max(240, travel * 1.5))
    return legs.map(({ end, length }) => ({ end, ms: budget * length / travel }))
  }
  return []
}
