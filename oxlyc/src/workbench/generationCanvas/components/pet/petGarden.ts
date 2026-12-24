import { petPost, type Drawing, type Choice } from './petPost'
import { keepsakeId } from './petKeepsakes'
import { at, bubbleOffset, distance, type Garden } from './petStage'
import type { PetElements } from './petFrames'
import type { PetPoint } from './petPaths'
import type { PetPose } from './PetSprite'

type GardenStage = Pick<PetElements, 'layer' | 'garden' | 'memory' | 'show' | 'onDecorate'> & {
  readonly field: Garden
  readonly feet: PetPoint
  signal: AbortSignal
  idle: () => void
  delayed: (callback: () => void, ms: number) => void
  still: () => boolean
  busy: () => boolean
}

// The prop extends beyond the flower bed on the left. Tuck it inside on a
// crowded board. Never move a node or change the garden's pointer target.
export function roomForProp({ home, raw }: Pick<Garden, 'home' | 'raw'>) {
  if (!home || home.x < 126) return false
  return !raw.some(r => r.left < home.x - 70 && r.right > home.x - 125 && r.top < home.y + 18 && r.bottom > home.y - 58)
}

const playPoses: Record<Drawing['kind'], readonly [PetPose, PetPose]> = {
  garden: ['can', 'flower'], bunny: ['clap', 'wave'], sky: ['reach', 'peek'],
  studio: ['camera', 'crown'], dream: ['yawn', 'imagine'], berry: ['berry', 'cheer'],
  lantern: ['reach', 'nose'], seaside: ['study', 'flail'], picnic: ['chew', 'cheer'],
}

// Reuse the existing interruptible life timer and layout measurements. This
// routine never writes to a canvas, opens an assistant session or sends work.
export function petGarden(stage: GardenStage) {
  const { garden, memory, show, signal, delayed, idle, still } = stage
  let currentId: string | undefined
  let playAfter = 0
  function decorate(page?: Drawing, choice?: Choice) {
    const id = page && keepsakeId(page) + (choice ?? '')
    if (currentId === id) return
    currentId = id
    playAfter = Date.now() + 2100
    stage.onDecorate(page && { ...page, choice })
  }
  const post = petPost(value => {
    memory.flower = post.flower
    show({ ...value, menu: stage.feet })
  }, delayed, still, ready => garden.toggleAttribute('data-pet-news', ready), level => {
    garden.dataset.bond = String(level)
    if (level >= 1) memory.bunny = true
  }, decorate)
  post.watchCalendar(signal)
  memory.flower = post.flower
  function position() {
    const { home, size } = stage.field
    stage.layer.style.setProperty('--pet-radius', size / 2 + 'px')
    garden.hidden = !home
    if (home) stage.layer.style.setProperty('--pet-garden-at', at(home))
    garden.toggleAttribute('data-prop-tucked', !roomForProp(stage.field))
  }
  function play(automatic: boolean) {
    const gift = post.playWithGift()
    if (!gift) {
      if (automatic) { idle(); return }
      show({ pose: 'flower', line: 'flower', memoryLine: post.recall('garden'),
        bubble: bubbleOffset(stage.field, stage.feet), effect: 'petals' })
      delayed(idle, 3200)
      return
    }
    playAfter = Date.now() + 110000
    const { page, answer } = gift
    const react = () => {
      if (automatic && stage.busy()) { idle(); return }
      // Let people work. Spoken recollections are for deliberate visits.
      const bubble = automatic ? undefined : bubbleOffset(stage.field, stage.feet)
      if (bubble) memory.lastAside = Date.now()
      show({ pose: answer?.pose ?? playPoses[page.kind][page.variant], playingWithGift: true,
        bubble, memoryLine: bubble && post.caption(page), effect: answer ? 'hearts' : 'petals' })
      delayed(idle, automatic ? 2000 : 3200)
    }
    if (still()) { react(); return }
    show({ pose: 'examine', left: true, playingWithGift: true })
    delayed(react, 580)
  }
  function wantsToPlay() {
    const home = stage.field.home
    return !!currentId && !!home && distance(stage.feet, home) < 25 &&
      Date.now() >= playAfter && !document.hidden && document.hasFocus()
  }
  return { post, position, play, wantsToPlay }
}
