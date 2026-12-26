import { kittenMotion, type KittenPose, type KittenTrick } from './kittenMotion'
import { kittenPerches, type KittenNode, type KittenWire } from './kittenPerches'
import { kittenVisits } from './kittenVisits'
import type { PetPoint } from './petPaths'
import { distance, moving } from './petStage'
import type { PetSceneState } from './petWatch'
import type { PuppyEvents } from './puppyBond'
import { catPose, type BorrowCompanion } from './petRompPartner'
import { createShuffleBag } from './petShuffle'

const pick = <T,>(items: T[]): T | undefined => items[Math.floor(Math.random() * items.length)]
const repertoire = ['scratch', 'wire', 'ranran', 'puppy', 'yarn', 'node', 'ranran', 'butterfly',
  'puppy', 'sleep', 'glow', 'stretch', 'ambush', 'dream'] as const
type Scene = typeof repertoire[number]
type Field = ReturnType<typeof kittenPerches>
type Wait = (ms: number) => Promise<void>
const interrupted = Symbol('kitten-interrupted')

// One timeline owns all waits, including the handoffs to Ranran and Xiaobai.
// The shared garden watcher interrupts it before a drag, zoom or tab change.
export function startKittenLife(root: HTMLElement, host: HTMLElement, actor: HTMLButtonElement,
  puppy: { current?: PuppyEvents }, still: boolean) {
  const m = kittenMotion(root)
  const { cat } = m
  const layer = root.parentElement!
  const abort = new AbortController()
  let sceneState: PetSceneState = 'ready'
  let clock = 0, generation = 0, next = 0
  let rejectWait: (() => void) | undefined
  let last: Scene | undefined, lastNode: string | undefined
  let target: KittenNode | KittenWire | undefined
  let first = true
  let leaveRomp: (() => void) | undefined
  let queue: Scene[] = [...repertoire]
  const draw = createShuffleBag(repertoire)
  const visits = kittenVisits(host, actor, m, puppy, interrupt)
  const graph = new MutationObserver(() => {
    if (!target) return
    if (!target.element.isConnected || 'angle' in target || target.element.matches('[data-selected=true], [data-status=running]')) interrupt()
  })
  const available = () => !abort.signal.aborted && sceneState === 'ready' && !document.hidden &&
    !layer.hidden && !layer.inert && !host.querySelector('.generation-canvas-v2__stage:is(' + moving + ')')

  function end() {
    const leave = leaveRomp
    leaveRomp = undefined
    leave?.()
    generation++
    window.clearTimeout(clock)
    window.clearTimeout(next)
    next = 0
    rejectWait?.()
    rejectWait = undefined
    graph.disconnect()
    target = undefined
    visits.release()
    m.clear()
  }
  function schedule(ms: number) {
    window.clearTimeout(next)
    next = window.setTimeout(() => {
      next = 0
      if (available()) void run()
    }, ms)
  }
  function interrupt() {
    const free = !target && !visits.active && cat.dataset.pose !== 'jump'
    end()
    const had = m.feet
    if (had) {
      m.set(had)
      m.pose('rest')
    }
    if (available()) schedule(free ? 900 : 80)
  }
  function watch(item: KittenNode | KittenWire) {
    target = item
    cat.dataset.source = item.id
    graph.observe(item.element, { attributeFilter: ['d', 'data-selected', 'data-status'] })
    if ('angle' in item) {
      const svg = item.element.ownerSVGElement
      if (svg) graph.observe(svg, { childList: true, subtree: true, attributeFilter: ['data-connection-style'] })
      const stage = item.element.closest('.generation-canvas-v2__stage')
      if (stage) graph.observe(stage, { attributeFilter: ['data-edges-hidden'] })
    }
  }
  function settle(field: Field) {
    const node = pick(field.nodes.filter(n => !!n.slide)) ?? pick(field.nodes)
    const spot = node ?? field.floor ?? field.wires[0]
    if (!spot) { m.forget(); return }
    if (node) watch(node)
    m.set(spot)
    m.pose(node ? 'rest' : 'cuddle', undefined, spot.x < field.width / 2)
    cat.dataset.scene = node ? 'node' : 'sleep'
  }
  async function onNode(node: KittenNode, slide: boolean, field: Field, wait: Wait) {
    watch(node)
    lastNode = node.id
    await wait(m.leap(node))
    const right = node.x < field.width / 2
    m.pose('rest', 'land', right)
    await wait(540)
    m.pose('rest', slide ? 'peek' : 'knead')
    if (!slide || !node.slide) { await wait(5200); return }
    await wait(1960)
    if (node.element.matches(':hover, :focus-within, [data-selected=true]')) return
    await wait(m.scratch(node.slide, right))
    const landing = field.land({ x: node.x, y: node.slide.bottom + 58 })
    if (landing) {
      // Shift from the clinging paw to the kitten's centre of gravity.
      m.set({ x: node.x, y: node.slide.bottom + 42 })
      if (distance(m.feet!, landing) < 32) m.set(landing)
      else await wait(m.leap(landing))
    } else m.set(node)
    m.pose('rest', 'land')
    await wait(570)
    m.pose('startled', 'peek')
    await wait(1630)
    m.cleanMark()
    graph.disconnect()
    target = undefined
    delete cat.dataset.source
  }
  async function onWire(wire: KittenWire, wait: Wait) {
    watch(wire)
    await wait(m.leap(wire))
    m.ride(wire, wire.angle, wire.follow)
    m.pose('rest', 'balance')
    await wait(2250)
    m.pose('rest', 'fish')
    await wait(3720)
  }
  async function floor(kind: Scene, spot: PetPoint, field: Field, wait: Wait) {
    const right = spot.x < field.width / 2
    const beat = (pose: KittenPose, trick: KittenTrick, ms: number, facing = right) => {
      m.pose(pose, trick, facing)
      return wait(ms)
    }
    await wait(m.leap(spot))
    await beat('rest', 'land', 530)
    if (kind === 'sleep') {
      await beat('cuddle', 'sleep', 9300)
    } else if (kind === 'dream') {
      await beat('cuddle', 'sleep', 3400)
      await beat('startled', 'startle', 700)
      await beat('rest', 'peek', 2100, !right)
      await beat('cuddle', 'sleep', 3400, !right)
    } else if (kind === 'glow') {
      await beat('rest', 'fish', 2680)
      await beat('startled', 'swat', 1270, !right)
      await beat('rest', 'knead', 2240, !right)
    } else if (kind === 'yarn' || kind === 'butterfly' || kind === 'ambush') {
      if (kind === 'ambush') await beat('rest', 'peek', 2100)
      else await beat('startled', kind, 4700)
      const chase = field.land({ x: spot.x + (right ? 85 : -85), y: spot.y })
      if (chase && distance(spot, chase) < 125) await wait(m.leap(chase))
      if (kind === 'ambush') {
        await beat('rest', 'land', 460)
        await beat('startled', 'swat', 1210, !right)
        await wait(m.leap(spot))
      }
      await beat('rest', 'knead', 2240, kind === 'ambush' ? !right : right)
    } else {
      await beat('rest', 'stretch', 3140)
      await beat('cuddle', 'purr', 2300)
    }
  }

  function choose(field: Field) {
    if (!queue.length) queue = repertoire.map(draw)
    // If a partner is busy, let the next available activity go first.
    for (const kind of queue) {
      // A visit needs floor space too, so a solo always fits when it does.
      // Keep the opening greeting and the user's first click for Ranran.
      if (!last && kind === 'ranran') continue
      if (kind === last && queue.length > 1) continue
      let play: ((wait: Wait) => Promise<void>) | undefined
      if (kind === 'puppy') play = visits.prepareDog(field)
      else if (kind === 'ranran') play = visits.prepareRanran(field)
      else if (kind === 'wire') {
        const wire = pick(field.wires)
        if (wire) play = wait => onWire(wire, wait)
      } else if (kind === 'node' || kind === 'scratch') {
        const cards = kind === 'node' ? field.nodes : field.nodes.filter(n => n.slide)
        const node = pick(cards.filter(n => n.id !== lastNode)) ?? pick(cards)
        if (node) play = wait => onNode(node, kind === 'scratch', field, wait)
      } else if (field.floor) {
        const point = field.floor
        play = wait => floor(kind, point, field, wait)
      }
      if (!play) continue
      queue.splice(queue.indexOf(kind), 1)
      last = kind
      cat.dataset.scene = kind
      return play
    }
    queue = []
  }

  async function onDance(node: KittenNode, wait: Wait) {
    watch(node)
    cat.dataset.scene = 'dance'
    await wait(m.leap(node))
    m.pose('rest', 'land', node.x < (node.rect.left + node.rect.right) / 2)
    await wait(380)
    m.pose('startled', 'startle')
    await wait(680)
    m.pose('startled', 'startle')
    await wait(680)
    m.pose('cuddle', 'purr')
    await wait(1320)
    m.pose('rest')
    cat.dataset.scene = 'node'
  }

  async function run(event?: KittenNode | 'spark', field = kittenPerches(host)) {
    end()
    const id = generation
    const wait: Wait = ms => new Promise((resolve, reject) => {
      if (id !== generation) { reject(interrupted); return }
      rejectWait = () => reject(interrupted)
      clock = window.setTimeout(() => { rejectWait = undefined; resolve() }, ms)
    })
    if (first || still || !m.feet) {
      settle(field)
      first = false
      if (!still) schedule(3200)
      return
    }
    // On empty canvases the remaining scenes can all require a card or
    // a busy partner. Draw from a fresh round instead of teleporting away.
    const play = event === 'spark' ? visits.prepareRanran(field, true)
      : event ? (wait: Wait) => onDance(event, wait) : choose(field) ?? choose(field)
    if (!play) {
      if (event === 'spark') m.pose('startled', 'startle')
      else settle(field)
      schedule(2950)
      return
    }
    try {
      await play(wait)
      if (id !== generation) return
      if (!target && cat.dataset.pose !== 'cuddle') m.pose('rest')
      schedule(1900 + 2500 * Math.random())
    } catch (error) {
      if (error !== interrupted) throw error
    }
  }

  function scene(state: PetSceneState) {
    const resume = state !== sceneState
    sceneState = state
    if (state !== 'ready') { interrupt(); return }
    if (leaveRomp) return
    if (!available()) return
    if (resume || !m.feet) { schedule(100); return }
    if (visits.active) return
    const field = kittenPerches(host)
    const anchor = target
    if (anchor) {
      const valid = 'angle' in anchor
        ? field.wires.some(w => w.element === anchor.element && distance(w, m.feet ?? anchor) < 10)
        : field.nodes.some(n => n.element === anchor.element &&
          Math.abs(n.rect.left - anchor.rect.left) < 1 && Math.abs(n.rect.right - anchor.rect.right) < 1 &&
          Math.abs(n.rect.bottom - anchor.rect.bottom) < 1 && Math.abs(n.y - anchor.y) < 1)
      if (!valid) interrupt()
    } else {
      const spot = field.land(m.feet)
      if (!spot || distance(spot, m.feet) > 2) interrupt()
    }
  }
  // Never take focus or a pointer capture. On a real edit stop a prank
  // immediately, even if the canvas hasn't started its drag yet.
  host.addEventListener('pointerdown', event => {
    if (visits.active || target?.element.closest('[data-node-id]')?.contains(event.target as Node)) interrupt()
  }, { capture: true, passive: true, signal: abort.signal })
  cat.addEventListener('dopi:kitten-spark', () => {
    if (still || first || leaveRomp || visits.active || !available() || !m.feet) return
    cat.dataset.scene = 'ranran'
    void run('spark')
  }, { signal: abort.signal })
  host.addEventListener('dopi:result-dance', event => {
    if (still || first || leaveRomp || visits.active || !available() || !m.feet) return
    const field = kittenPerches(host)
    const spot = field.nodes.find(node => node.element === event.target)
    if (spot) void run(spot, field)
  }, { signal: abort.signal })
  const romp: BorrowCompanion = (cancel, spontaneous) => {
    if (leaveRomp || !available() || cat.hidden) return
    if (spontaneous && (!next || target || first || cat.dataset.pose !== 'rest' || visits.active)) return
    end()
    leaveRomp = cancel
    cat.dataset.scene = 'romp'
    return {
      place: m.set,
      act: (mood, right) => {
        const [pose, trick] = catPose[mood]
        m.pose(pose, trick, right)
      },
      done() {
        if (leaveRomp !== cancel) return
        leaveRomp = undefined
        m.pose('rest')
        cat.dataset.scene = 'rest'
        if (!still && available()) schedule(2700)
      },
    }
  }
  schedule(40)
  return { scene, romp, destroy() { abort.abort(); end() } }
}
