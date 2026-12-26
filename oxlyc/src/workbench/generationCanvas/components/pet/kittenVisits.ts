import type { KittenMotion } from './kittenMotion'
import type { kittenPerches } from './kittenPerches'
import type { PetPoint } from './petPaths'
import { distance } from './petStage'
import type { PuppyEvents, KittenVisit } from './puppyBond'
import { kittenGames } from './puppyKitten'
import { createShuffleBag } from './petShuffle'
import type { PlasmaPose } from './usePetPlasma'

type Field = ReturnType<typeof kittenPerches>
type Wait = (ms: number) => Promise<void>
const visits = ['cuddle', 'tickle', 'flowers'] as const

export function kittenVisits(host: HTMLElement, actor: HTMLButtonElement, m: KittenMotion,
  puppy: { current?: PuppyEvents }, cancel: () => void) {
  let visit: KittenVisit | undefined
  let playing = false
  let turn = 0, first = true
  const draw = createShuffleBag(kittenGames, () => first ? 0 : Math.random())
  let next = draw()
  first = false
  const observed = new MutationObserver(() => {
    if (playing && !actor.dataset.kittenReady) cancel()
  })
  const cue = (pose: PlasmaPose | 'idle') => actor.dispatchEvent(new CustomEvent('dopi:kitten-pet', { detail: { pose } }))
  function release() {
    observed.disconnect()
    if (playing) cue('idle')
    playing = false
    const last = visit
    visit = undefined
    last?.done()
  }
  function local(element: Element, fraction = 1) {
    const view = host.getBoundingClientRect(), box = element.getBoundingClientRect()
    const scale = view.width / host.clientWidth || 1
    return {
      x: (box.left + box.width / 2 - view.left) / scale,
      y: (box.top + box.height * fraction - view.top) / scale,
      width: box.width / scale,
    }
  }
  // Check the approach in open space. The last few pixels deliberately
  // overlap the transparent margins of the two drawings for nose contact.
  function side(field: Field, feet: PetPoint, left: boolean, offset: number) {
    const approach = { x: feet.x + (left ? -offset : offset), y: feet.y }
    const free = field.land(approach)
    return !!free && distance(approach, free) < 10
  }
  function prepareDog(field: Field) {
    const dog = host.querySelector<HTMLElement>('.garden-puppy:not([hidden]) [data-puppy]:not([data-puppy-cage])')
    if (!dog || !puppy.current) return
    const feet = local(dog)
    const west = dog.closest('.garden-puppy')?.getAttribute('data-west') === 'true'
    for (const left of [west, !west]) {
      if (!side(field, feet, left, 81)) continue
      const kind = next
      visit = puppy.current.meetKitten(kind, left, cancel)
      if (!visit) continue
      // Leave room between the two faces for the ball or butterfly.
      const gap = kind === 'yarn' || kind === 'butterfly' ? 79 : 58
      const target = { x: visit.feet.x + (left ? -gap : gap), y: visit.feet.y - 3 }
      return async (wait: Wait) => {
        m.cat.dataset.game = kind
        await wait(m.leap(target))
        const ms = visit?.arrive((pose, trick) => m.pose(pose, trick, left)) ?? 0
        if (ms) next = draw()
        await wait(ms)
        release()
      }
    }
  }

  function prepareRanran(field: Field, startled = false) {
    if (!actor.dataset.kittenReady || actor.matches(':hover, :focus-visible') || actor.closest('[hidden], [inert]')) return
    const cradle = actor.querySelector('[data-cat-cradle]')
    if (!cradle || !field.floor) return
    const feet = local(actor)
    const left = side(field, feet, true, feet.width / 2 + 40)
    const space = left || side(field, feet, false, feet.width / 2 + 40)
    const offset = feet.width * .28 + 20
    const beside = { x: feet.x + (left ? -offset : offset), y: feet.y - 5 }
    const kind = space && !startled ? visits[turn % visits.length] : 'cuddle'
    if (!startled) turn++
    return async (wait: Wait) => {
      playing = true
      observed.observe(actor, { attributeFilter: ['data-kitten-ready'] })
      m.cat.dataset.game = kind
      if (kind === 'cuddle') {
        if (startled) m.pose('startled', 'startle', feet.x > (m.feet?.x ?? 0))
        cue('reach')
        await wait(startled ? 640 : 430)
        const hands = local(cradle, .94)
        await wait(m.leap(hands, 'into'))
        cue('catch')
        m.cat.hidden = true
        await wait(430)
        cue('stroke')
        await wait(2420)
        cue('release')
        const to = field.land({ x: feet.x + (left ? -115 : 115), y: feet.y }) ?? field.floor!
        await wait(m.leap(to, 'out'))
        m.pose('cuddle', 'purr', left)
      } else {
        cue(kind === 'tickle' ? 'pet' : 'play')
        await wait(m.leap(beside))
        if (kind === 'tickle') {
          m.pose('cuddle', 'rub', left)
          await wait(1220)
          cue('tickle')
          await wait(1180)
          cue('sneeze')
          await wait(180)
          m.pose('startled', 'startle')
        } else {
          m.pose('startled', 'butterfly', left)
          await wait(2270)
          cue('delight')
          m.pose('rest', 'purr')
        }
      }
      await wait(1260)
      release()
    }
  }
  return { prepareDog, prepareRanran, release, get active() { return playing || !!visit } }
}
