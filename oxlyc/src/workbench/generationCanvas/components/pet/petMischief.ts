import { MEDIA_SPACE_START_EVENT } from '../../../../media/mediaSpaceGesture'
import type { PetPoint } from './petPaths'
import type { Garden } from './petStage'
import { planVisit, type NodeVisit } from './petVisits'
import { prankBeats, prankClock, prankStories, type PrankBeat } from './petPrankPlan'
import { stagePrank } from './petPrankScene'
import { snacks, type Snack } from './petGnaw'
import { GRIP_MOUTH } from './petGrip'
import { biteMark } from './petBiteMark'

const tossProps = ['brick', 'bomb', 'hammer', 'duck', 'bunny'] as const
export type TossProp = typeof tossProps[number]
export type Trick = 'kick' | 'push' | 'nibble' | 'toss'
export type Toss = { item: TossProp; fromX: number; fromY: number; xRatio: number; yRatio: number }
const toss: PrankBeat[] = [
  { pose: 'hide', ms: 620 }, { pose: 'wink', ms: 1040, line: 'toss' },
  { pose: 'land', ms: 310 }, { pose: 'twirl', ms: 2000, impact: true },
  { pose: 'giggle', ms: 1150 }, { pose: 'wink', ms: 1600 },
]

// Scallops follow the mouth in node-local coordinates, also on zoomed boards.
// Extend the other edges past the caption, sockets and controls.
function bite(scene: NodeVisit, snack: Snack, count: number, rise: number) {
  const { card, rect, anchor, edge } = scene
  const scale = card.offsetWidth / (rect.right - rect.left)
  const top = edge === 'top'
  const along = (top ? anchor.x - rect.left : anchor.y - (GRIP_MOUTH + rise) * scene.actorScale - rect.top) * scale
  const length = top ? card.offsetWidth : card.offsetHeight
  // Even the widest bite (2.25 radii) must stay under the lip during
  // recoil. Limit the depth to one screen pixel at any canvas zoom.
  const radius = Math.max(0, Math.min((top ? card.offsetHeight : card.offsetWidth) / 8,
    Math.min(7, 3 + count * .85) * scale, along / 2.5, (length - along) / 2.5))
  function point(depth: number, offset: number) {
    if (top) return `${along + offset}px ${depth}px`
    return `${edge === 'left' ? depth : card.offsetWidth - depth}px ${along + offset}px`
  }
  const points = ['-200% -200%', '300% -200%', '300% 300%', '-200% 300%']
  const cut = [point(-150, -2.5 * radius)]
  const depthScale = Math.min(.17, scale / Math.max(1, 2.25 * radius))
  for (const [depth, offset] of biteMark(snack, count, radius)) cut.push(point(depth * depthScale, offset))
  cut.push(point(-150, 2.5 * radius))
  points.splice(top ? 1 : edge === 'left' ? 4 : 2, 0, ...(edge === 'left' ? cut.reverse() : cut))
  const mask = { clipPath: `polygon(${points.join(',')})` }
  return card.animate([mask, mask], { duration: 1, fill: 'forwards' })
}


// Alternate bites with a shuffled set of other tricks. Only count a trick
// when the prop actually leaves her hand or her foot/teeth reach the card.
export function trickRotation() {
  const others: Trick[] = ['toss', 'kick', 'push']
  let remaining = [...others]
  let previous: Trick | undefined
  return {
    pick(canReach: boolean, roll: number): Trick {
      if (!canReach) return 'toss'
      if (!previous) return roll < .5 ? 'nibble' : others[Math.floor((roll * 2 - 1) * others.length)]
      return previous === 'nibble' ? remaining[Math.floor(roll * remaining.length)] : 'nibble'
    },
    commit(item: Trick) {
      previous = item
      remaining = remaining.filter(choice => choice !== item)
      if (!remaining.length) remaining = [...others]
    },
  }
}

export function canvasCovered(host: HTMLElement) {
  return !!(host.closest('[data-media-preview-open="true"]') || document.querySelector('[aria-modal="true"], [data-canvas-orb-board]'))
}

export function canvasBusy(host: HTMLElement) {
  return !!(canvasCovered(host) || host.querySelector('[data-status="running"], [data-status="queued"], [data-tidying="true"]') ||
    [...host.querySelectorAll('video, audio')].some(el => el instanceof HTMLMediaElement && !el.paused && !el.loop))
}

export function petMischief(host: HTMLElement, signal: AbortSignal, interrupt: () => void,
  onToy: (toy: Toss | undefined) => void, layer: HTMLElement) {
  const clock = prankClock()
  const choose = prankStories()
  let clearScene: (() => void) | undefined
  let caughtUntil = 0
  let active: Trick | undefined
  let grip: NodeVisit | undefined
  let editing = false
  let quickBite = false
  let gripArea: { left: number; top: number; scale: number } | undefined
  // The pet can go back to roaming while her toy stays on the glass.
  let toyVisible = false
  const rotation = trickRotation()
  let prop = Math.floor(Math.random() * tossProps.length)
  let taste = Math.floor(Math.random() * snacks.length)
  let effects: Animation[] = []
  const restore = () => {
    clearScene?.()
    clearScene = undefined
    for (const effect of effects) effect.cancel()
    effects = []
  }
  const clear = () => {
    if (!active) return
    active = undefined
    grip = undefined
    gripArea = undefined
    restore()
    quickBite = false
  }
  const resetIdle = () => {
    clock.reset()
    if (active && !grip) interrupt()
    else if (grip) restore()
  }
  const dismissToy = () => {
    if (!toyVisible) return
    toyVisible = false
    onToy(undefined)
  }
  const activity = (event: Event) => {
    if (clearScene || toyVisible) caughtUntil = Date.now() + 2700
    dismissToy()
    const key = (event.type === 'keydown' || event.type === 'keyup') && (event as KeyboardEvent).key !== 'Escape'
    const press = (event.type === 'pointerdown' || event.type === 'click') && (event as MouseEvent).button === 0
    const pet = grip && event.target instanceof Element && event.target.closest('[data-pet-layer]')
    if (grip) {
      clock.reset()
      if (pet || (quickBite && (key || press) && event.target instanceof Node && !grip.card.contains(event.target))) return
      editing = true
      restore()
      return
    }
    resetIdle()
  }
  signal.addEventListener('abort', dismissToy, { once: true })
  signal.addEventListener('abort', clear, { once: true })
  // Restore synchronously in capture, before any editor drag or zoom starts.
  for (const name of ['pointerdown', 'click', 'wheel', 'dragenter']) {
    document.addEventListener(name, activity, { capture: true, passive: true, signal })
  }
  document.addEventListener('pointermove', event => {
    if (grip) {
      clock.reset()
      // Put the whole hit area back before the press. The teeth and crumbs
      // live outside the card and can keep moving throughout the drag.
      if (gripArea && quickBite && !event.buttons) {
        const x = (event.clientX - gripArea.left) / gripArea.scale
        const y = (event.clientY - gripArea.top) / gripArea.scale
        const r = grip.rect
        if (x < r.left - 30 || x > r.right + 30 || y < r.top - 30 || y > r.bottom + 30) {
          editing = false
          return
        }
      }
      if (!editing) { editing = true; restore() }
      return
    }
    activity(event)
  }, { capture: true, passive: true, signal })
  // The media/pan shortcut may own Space before our key listeners run.
  for (const name of ['keydown', 'keyup', MEDIA_SPACE_START_EVENT]) {
    window.addEventListener(name, activity, { capture: true, passive: true, signal })
  }
  document.addEventListener('visibilitychange', resetIdle, { signal })
  window.addEventListener('blur', resetIdle, { signal })
  window.addEventListener('focus', resetIdle, { signal })

  function plan(field: Garden, feet: PetPoint) {
    const level = clock.due()
    if (!level || active || toyVisible || document.hidden || !document.hasFocus()) return
    if (canvasBusy(host)) {
      resetIdle()
      return
    }
    const candidates = field.nodes.filter(n => n.element && n.element.dataset.renderMode !== 'lightweight' &&
      n.element.dataset.status !== 'error' && n.element.dataset.status !== 'recoverable' &&
      ['image', 'video', 'audio', 'text'].includes(n.element.dataset.kind || '') &&
      n.right - n.left >= 50 && n.bottom - n.top >= 36)
    const nearby = (r: Garden['nodes'][number]) => Math.hypot(Math.max(0, r.left - feet.x, feet.x - r.right),
      Math.max(0, r.top - feet.y, feet.y - r.bottom))
    let scene: NodeVisit | undefined
    for (const n of candidates.sort((a, b) => nearby(a) - nearby(b)).slice(0, 4)) {
      scene = planVisit(field, feet, 'wander', n.element?.dataset.nodeId, undefined, true)
      if (scene) break
    }
    const trick: Trick = level === 'small' || !scene ? rotation.pick(!!scene, Math.random())
      : Math.random() < .5 ? 'kick' : 'push'
    if (trick === 'toss') scene = undefined
    const story = scene && trick !== 'nibble' ? choose(level) : undefined
    active = trick
    const impact = () => {
      clock.played()
      if (level === 'small') rotation.commit(trick)
      if (!scene) {
        toyVisible = true
        onToy({
          item: tossProps[prop++ % tossProps.length], fromX: feet.x, fromY: feet.y - 51,
          xRatio: .38 + Math.random() * .24, yRatio: .35 + Math.random() * .25,
        })
        return
      }
      if (story) clearScene = stagePrank(layer, field, scene, level, story, resetIdle)
    }
    return { scene, trick, level, story, beats: story ? prankBeats(story, trick === 'kick') : toss, impact }
  }
  function latch(scene: NodeVisit, quick = false) {
    const snack = snacks[taste]
    const idleSnack = active === 'nibble'
    quickBite = quick
    active = 'nibble'
    grip = scene
    const rect = host.getBoundingClientRect()
    gripArea = { left: rect.left, top: rect.top, scale: host.clientWidth ? rect.width / host.clientWidth : 1 }
    editing = scene.card.matches(':hover, :focus-within, [data-selected="true"]')
    let hits = 0
    return { snack, letGo: restore, chomp(rise: number) {
      if (++hits === 1) {
        if (idleSnack) {
          clock.played()
          rotation.commit('nibble')
        }
        taste = (taste + 1) % snacks.length
      }
      if (!editing && !scene.card.matches(':hover, :focus-within, [data-selected="true"]')) {
        restore()
        effects = [bite(scene, snack, hits, rise)]
      }
    } }
  }
  return { plan, clear, latch, get active() { return !!active }, get gripping() { return !!grip },
    get caught() { return Date.now() < caughtUntil },
    get canSnack() { return !active } }
}
