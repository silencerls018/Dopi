import { pastimeKinds, type Pastime } from './petPastimes'
import { playthings, type Plaything } from './petPlaythings'
import { createShuffleBag } from './petShuffle'

const classics = ['butterfly', 'photo', 'sketch', 'dance', 'peek', 'berry', 'water'] as const
export type Activity =
  | { type: 'game'; name: Pastime }
  | { type: 'toy'; name: Plaything }
  | { type: 'story'; name: typeof classics[number] }
  | { type: 'nibble'; name: 'nibble' }

export type PlaySession = Activity & { round: number; until: number }
const minute = 60_000

// A session owns a favourite activity, never a DOM element, path or timer.
// Stop/relayout may discard an individual animation without losing the game.
export function createPlaySessions(random = Math.random, now = () => performance.now()) {
  const game = createShuffleBag(pastimeKinds, random)
  const toy = createShuffleBag(playthings, random)
  const story = createShuffleBag(classics, random)
  let current: PlaySession | undefined
  let previous: Activity['type'] | undefined
  let pausedAt: number | undefined

  function begin(activity: Activity) {
    // Switch at a natural break. Leave time for even the longest last
    // throw, retrieval and rest to finish inside the ten-minute window.
    const duration = (5 + random() * 4.25) * minute
    current = { ...activity, round: 0, until: now() + duration }
    previous = activity.type
    return current
  }
  function choose(hasNodes: boolean) {
    if (current) return current
    const roll = random()
    if (hasNodes && previous !== 'nibble' && roll < .42) return begin({ type: 'nibble', name: 'nibble' })
    if (previous !== 'toy' && roll < (hasNodes ? .65 : .28)) return begin({ type: 'toy', name: toy() })
    if (previous === 'game' || (previous !== 'story' && roll > .9)) return begin({ type: 'story', name: story() })
    return begin({ type: 'game', name: game() })
  }
  function end() {
    pausedAt = undefined
    current = undefined
  }
  function pause() {
    if (current && pausedAt === undefined) pausedAt = now()
  }
  function resume() {
    if (current && pausedAt !== undefined) current.until += now() - pausedAt
    pausedAt = undefined
  }
  function check() {
    if (current && pausedAt === undefined && now() >= current.until) end()
    return current
  }
  return { choose, check, end, pause, resume,
    fallback: () => begin({ type: 'game', name: game() }),
    get active() { return !!current },
    get rest() {
      if (!current) return 0
      return current.type === 'nibble' ? 6000 + 6500 * random() : 2400 + 3900 * random()
    },
  }
}
