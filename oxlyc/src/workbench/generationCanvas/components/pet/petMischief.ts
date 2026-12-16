import { MEDIA_SPACE_START_EVENT } from '../../../../media/mediaSpaceGesture'
import type { PetPoint } from './petPaths'
import { distance, type Garden } from './petStage'
import { planVisit, type NodeVisit } from './petVisits'
import type { Beat } from './petStories'
import { snacks, type Snack } from './petGnaw'
import { GRIP_MOUTH } from './petGrip'
import { biteMark } from './petBiteMark'

const tossProps = ['brick', 'bomb', 'hammer', 'duck', 'bunny'] as const
export type TossProp = typeof tossProps[number]
export type Trick = 'kick' | 'push' | 'nibble' | 'toss'
export type Toss = { item: TossProp; fromX: number; fromY: number; xRatio: number; yRatio: number }
type Cue = Beat & { impact?: boolean }
const shocked: Cue = { pose: 'pout', ms: 2100, line: 'tantrum' }
const tricks: Record<Exclude<Trick, 'nibble'>, Cue[]> = {
  kick: [
    { pose: 'tease', ms: 680 }, { pose: 'pout', ms: 690 }, { pose: 'land', ms: 255 },
    { pose: 'flail', ms: 225 }, { pose: 'flail', ms: 310, impact: true, effect: 'stars' },
    { pose: 'blink', ms: 490 }, shocked, { pose: 'hide', ms: 1450 },
  ],
  push: [
    { pose: 'tease', ms: 870 }, { pose: 'inhale', ms: 390 }, { pose: 'brace', ms: 380 },
    { pose: 'reachOut', ms: 420, impact: true }, { pose: 'blink', ms: 220 }, shocked,
  ],
  toss: [
    { pose: 'hide', ms: 620 }, { pose: 'wink', ms: 1040, line: 'toss' },
    { pose: 'land', ms: 310 }, { pose: 'twirl', ms: 2000, impact: true },
    { pose: 'giggle', ms: 1150 }, { pose: 'wink', ms: 1600 },
  ],
}

// Compose AFTER the board's translate. Never write positions, styles, undo
// history or media. Cancelling these handles exposes the current React layout.
function scatter(field: Garden, scene: NodeVisit) {
  const sign = scene.edge === 'left' ? 1 : -1
  return field.nodes.flatMap(({ element, left, right, top, bottom }, i) => {
    if (!element?.isConnected) return []
    const force = element === scene.card ? 1 : .6 + Math.random() * .4
    const angle = (i % 2 ? -1 : 1) * (14 + 22 * Math.random()) * force
    const x = sign * Math.min(145, (right - left) * .38) * force
    const y = (i % 3 ? -1 : 1) * Math.min(94, (bottom - top) * .33) * force
    const transform = (f: number) => `translate(${x * f}px, ${y * f}px) rotate(${angle * f}deg)`
    return [element.animate([0, 1.36, .74, 1.09, 1].map(f => ({ transform: transform(f) })), {
      composite: 'add', easing: 'ease-out', duration: 690, fill: 'forwards',
      delay: Math.min(340, distance(scene.anchor, { x: (left + right) / 2, y: (top + bottom) / 2 }) * .32),
    })]
  })
}

// Scallops follow the mouth in node-local coordinates, also on zoomed boards.
// Extend the other edges past the caption, sockets and controls.
function bite(scene: NodeVisit, snack: Snack, count: number, rise: number) {
  const { card, rect, anchor, edge } = scene
  const scale = card.offsetWidth / (rect.right - rect.left)
  const y = (anchor.y - GRIP_MOUTH - rise - rect.top) * scale
  const size = Math.min(snack === 'gulp' ? 16 : 12, 4 + count * .85)
  const radius = Math.min(card.offsetWidth / 8, size * scale, y / 2.5, (card.offsetHeight - y) / 2.5)
  const side = edge === 'left' ? 1 : -1
  const x = side === 1 ? 0 : card.offsetWidth
  const points = ['-200% -200%', '300% -200%', '300% 300%', '-200% 300%']
  const cut = [`${x - side * 150}px ${y - 2.5 * radius}px`]
  for (const [dx, dy] of biteMark(snack, count, radius)) cut.push(`${x + side * dx}px ${y + dy}px`)
  cut.push(`${x - side * 150}px ${y + 2.5 * radius}px`)
  points.splice(side === 1 ? 4 : 2, 0, ...(side === 1 ? cut.reverse() : cut))
  const mask = { clipPath: `polygon(${points.join(',')})` }
  return card.animate([mask, mask], { duration: 1, fill: 'forwards' })
}

const idleMs = 90_000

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

function canvasBusy(host: HTMLElement) {
  return !!(canvasCovered(host) || host.querySelector('[data-status="running"], [data-status="queued"], [data-tidying="true"]') ||
    [...host.querySelectorAll('video, audio')].some(el => el instanceof HTMLMediaElement && !el.paused && !el.loop))
}

export function petMischief(host: HTMLElement, signal: AbortSignal, interrupt: () => void,
  onToy: (toy: Toss | undefined) => void) {
  let eligibleAt = Date.now() + idleMs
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
    for (const effect of effects) effect.cancel()
    effects = []
  }
  const clear = () => {
    if (!active) return
    active = undefined
    grip = undefined
    gripArea = undefined
    restore()
    if (!quickBite) eligibleAt = Date.now() + idleMs
    quickBite = false
  }
  const resetIdle = () => {
    eligibleAt = Date.now() + idleMs
    if (active && !quickBite) interrupt()
  }
  const dismissToy = () => {
    if (!toyVisible) return
    toyVisible = false
    onToy(undefined)
  }
  const activity = (event: Event) => {
    dismissToy()
    const key = (event.type === 'keydown' || event.type === 'keyup') && (event as KeyboardEvent).key !== 'Escape'
    const press = (event.type === 'pointerdown' || event.type === 'click') && (event as MouseEvent).button === 0
    const pet = grip && event.target instanceof Element && event.target.closest('[data-pet-layer]')
    if (grip && (quickBite || ((key || press) && !pet))) {
      eligibleAt = Date.now() + idleMs
      if (quickBite && (pet || ((key || press) && event.target instanceof Node && !grip.card.contains(event.target)))) return
      editing = true
      restore()
      return
    }
    resetIdle()
  }
  signal.addEventListener('abort', dismissToy, { once: true })
  // Restore synchronously in capture, before any editor drag or zoom starts.
  for (const name of ['pointerdown', 'click', 'wheel', 'dragenter']) {
    document.addEventListener(name, activity, { capture: true, passive: true, signal })
  }
  document.addEventListener('pointermove', event => {
    if (grip) {
      eligibleAt = Date.now() + idleMs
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
    // Let the user move towards the pet and watch her finish. Restore when
    // aiming at a shifted card so a click always lands on its real controls.
    if (!active || active === 'toss' || (event.target instanceof Element && event.target.closest('[data-node-id]'))) activity(event)
  }, { capture: true, passive: true, signal })
  // The media/pan shortcut may own Space before our key listeners run.
  for (const name of ['keydown', 'keyup', MEDIA_SPACE_START_EVENT]) {
    window.addEventListener(name, activity, { capture: true, passive: true, signal })
  }
  document.addEventListener('visibilitychange', resetIdle, { signal })
  window.addEventListener('blur', resetIdle, { signal })
  window.addEventListener('focus', resetIdle, { signal })

  function plan(field: Garden, feet: PetPoint) {
    if (active || toyVisible || Date.now() < eligibleAt || document.hidden || !document.hasFocus()) return
    if (canvasBusy(host)) {
      resetIdle()
      return
    }
    const candidates = field.nodes.filter(n => n.element && n.element.dataset.renderMode !== 'lightweight' && n.element.dataset.status !== 'error' &&
      n.right - n.left >= 50 && n.bottom - n.top >= 36)
    const nearby = (r: Garden['nodes'][number]) => Math.hypot(Math.max(0, r.left - feet.x, feet.x - r.right),
      Math.max(0, r.top - feet.y, feet.y - r.bottom))
    let scene: NodeVisit | undefined
    for (const n of candidates.sort((a, b) => nearby(a) - nearby(b)).slice(0, 4)) {
      scene = planVisit(field, feet, 'wander', n.element?.dataset.nodeId, undefined, true)
      if (scene) break
    }
    const trick = rotation.pick(!!scene, Math.random())
    if (trick === 'toss') scene = undefined
    active = trick
    const impact = () => {
      rotation.commit(trick)
      if (!scene) {
        toyVisible = true
        onToy({
          item: tossProps[prop++ % tossProps.length], fromX: feet.x, fromY: feet.y - 51,
          xRatio: .38 + Math.random() * .24, yRatio: .35 + Math.random() * .25,
        })
        return
      }
      effects = scatter(field, scene)
    }
    return { scene, trick, beats: trick === 'nibble' ? [] : tricks[trick], impact }
  }
  function latch(scene: NodeVisit, quick = false) {
    const snack = snacks[taste]
    quickBite = quick
    active = 'nibble'
    grip = scene
    const rect = host.getBoundingClientRect()
    gripArea = { left: rect.left, top: rect.top, scale: host.clientWidth ? rect.width / host.clientWidth : 1 }
    editing = scene.card.matches(':hover, :focus-within, [data-selected="true"]')
    let hits = 0
    return { snack, chomp(rise: number) {
      if (++hits === 1) {
        if (!quick) rotation.commit('nibble')
        taste = (taste + 1) % snacks.length
      }
      if (!editing && !scene.card.matches(':hover, :focus-within, [data-selected="true"]')) {
        restore()
        effects = [bite(scene, snack, hits, rise)]
      }
    } }
  }
  return { plan, clear, latch, get active() { return !!active }, get gripping() { return !!grip },
    get canSnack() { return !active } }
}
