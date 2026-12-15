import React from 'react'
import { PetPlaything } from './PetPlaything'
import type { Plaything } from './petPlaythings'
import type { PetPoint } from './petPaths'
import type { ToyTrip } from './petToyLayout'
import type { ToyFloor } from './petToyPlay'
import './petToyFloor.css'

type Props = { trip: ToyTrip; chosen: boolean; collecting?: PetPoint; delay: number }

const FloorToy = React.memo(function FloorToy({ trip, chosen, collecting, delay }: Props) {
  const ref = React.useRef<HTMLSpanElement>(null)
  React.useLayoutEffect(() => {
    const el = ref.current!
    const { samples, left, duration } = trip
    const frames = samples.map(({ x, y, angle, squash, offset }) => ({
      offset: collecting ? (1 - offset) * .86 : offset,
      transform: `translate3d(${x}px,${y}px,0) scaleX(${left ? -1 : 1}) rotate(${angle}deg) scale(${1 / Math.sqrt(squash)},${squash})`,
    }))
    if (collecting) {
      frames.reverse()
      frames.push({ offset: 1, transform: `translate3d(${collecting.x}px,${collecting.y - 21}px,0) scaleX(${left ? -1 : 1}) rotate(0deg) scale(0,0)` })
    }
    el.dataset.toyState = collecting ? 'returning' : 'flying'
    const flight = el.animate(frames, { duration: collecting ? duration * .65 : duration, delay, fill: 'both' })
    const contact = !collecting && samples.find(t => t.y === trip.end.y && t.squash < 1)
    const timer = contact ? window.setTimeout(() => { el.dataset.toyState = 'rolling' }, contact.offset * duration) : undefined
    flight.onfinish = () => {
      window.clearTimeout(timer)
      el.style.transform = frames[frames.length - 1].transform
      el.dataset.toyState = collecting ? 'stored' : 'resting'
      flight.cancel()
    }
    return () => {
      window.clearTimeout(timer)
      flight.onfinish = null
      flight.cancel()
    }
  }, [trip, collecting, delay])
  return <span ref={ref} data-toy-item={trip.item} data-chosen={chosen || undefined}>
    <PetPlaything item={trip.item} />
  </span>
})

export function PetToyFloor({ floor }: { floor: ToyFloor }) {
  return <div className="pet-toy-floor" aria-hidden="true">
    {floor.trips.map((trip, index) => <FloorToy key={trip.item} trip={trip} chosen={floor.chosen === trip.item}
      collecting={floor.collecting} delay={floor.collecting ? index * 120 : 0} />)}
  </div>
}

export function PetToyHands({ item }: { item: Plaything }) {
  return <span className="pet-toy-hands" aria-hidden="true"><i><PetPlaything item={item} /></i></span>
}
