import type { PetFrame, PetMemory } from './petFrames'
import { createShuffleBag } from './petShuffle'
import { bubbleOffset, type Garden } from './petStage'
import type { PetPoint } from './petPaths'
import { petWords, type PetLine } from './petWords'

// Draw once per spoken line. Switching from pinch to squish, for example,
// should leave both the text and the bubble animation alone.
export function createLinePicker(random = Math.random) {
  const bags = new Map<PetLine, () => number>()
  let current: PetLine | undefined
  let index = 0
  return ({ line, bubble, memoryLine, visit }: PetFrame) => {
    if (!line || !bubble || memoryLine || visit?.line) {
      current = undefined
      return
    }
    if (current === line) return index
    let draw = bags.get(line)
    if (!draw) {
      draw = createShuffleBag(petWords('zh')[line].map((_, i) => i), random)
      bags.set(line, draw)
    }
    current = line
    index = draw()
    return index
  }
}

// Re-evaluate the actual view and local time at each opportunity. Alternate
// eligible subjects so a busy board at night still gets both kinds of lines.
export function createSmallTalk(memory: PetMemory) {
  const heard = new Map<PetLine, number>()
  let last = -Infinity
  return (field: Garden, feet: PetPoint, ms: number, canSpeak: () => boolean): PetFrame | undefined => {
    const now = Date.now()
    // Other activities speak after 55–85s of quiet. Use a slightly earlier
    // break, then leave several rounds free for the activity's own captions.
    if (ms < 2400 || now - last < 150000 || now - (memory.lastAside ?? -Infinity) < 50000 || !canSpeak()) return
    const bubble = bubbleOffset(field, feet)
    if (!bubble) return
    const hour = new Date(now).getHours()
    const topics: PetLine[] = []
    if (hour >= 22 || hour < 6) topics.push('night')
    else if (hour < 10) topics.push('morning')
    if (field.nodeCount > 12) topics.push('crowded')
    else if (!field.nodeCount) topics.push('openSpace')
    if (field.nodeCount) topics.push('tease')
    if (memory.flower !== undefined && field.home) topics.push(memory.flower ? 'bowFlower' : 'starFlower')
    const line = topics.reduce((a, b) => (heard.get(a) ?? -Infinity) <= (heard.get(b) ?? -Infinity) ? a : b)
    heard.set(line, now)
    last = memory.lastAside = now
    const pose = line === 'night' ? 'hug' : line === 'morning' ? 'stretch'
      : line === 'starFlower' || line === 'bowFlower' ? 'flower' : 'tease'
    return { pose, line, bubble }
  }
}
