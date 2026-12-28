import React from 'react'
import { useFlowPaused } from '../useFlowPaused'
import { KittenSprite } from './KittenSprite'
import { startKittenLife } from './kittenLife'
import type { PuppyEvents } from './puppyBond'
import './gardenKitten.css'

type Props = {
  host: HTMLElement
  actor: React.RefObject<HTMLButtonElement | null>
  puppy: React.MutableRefObject<PuppyEvents | undefined>
  scene: React.MutableRefObject<ReturnType<typeof startKittenLife> | undefined>
}

function Trinkets() {
  return <>
    <svg className="kitten-yarn" viewBox="0 0 36 24">
      <path d="M2 21Q6 17 9 21T20 19" fill="none" stroke="#d87385" strokeWidth="1.6" />
      <circle cx="23" cy="12" r="10" fill="#ec8391" stroke="#9e515c" />
      <path d="M16 5Q21 9 21 20M20 3Q24 6 24 13M25 3Q28 5 28 9M14 11L19 9M14 15L20 12M16 18L21 15M32 10Q24 11 21 21M32 14Q27 15 25 21"
        fill="none" strokeLinecap="round" stroke="#ffcebd" strokeWidth="1.6" />
    </svg>
    <svg className="kitten-flutter" viewBox="0 0 26 23" fill="#ffc5d6" stroke="#fff4e9" strokeWidth="1.3">
      <path d="M13 12C-1-10-3 7 7 12C-2 16 8 25 13 12Z" />
      <path d="M13 12C27-10 29 7 19 12C28 16 18 25 13 12Z" />
      <path d="M13 9v6" stroke="#854b60" strokeWidth="2.2" strokeLinecap="round" />
    </svg>
    <svg className="kitten-heart" viewBox="0 0 16 16">
      <path d="M8 14C-5 6 4-2 8 4C12-2 21 6 8 14Z" fill="#ff8d9c" stroke="#fff7ed" strokeWidth="1.5" />
    </svg>
    <span className="kitten-zzz">z<small>z</small></span>
    <i className="kitten-glow" />
  </>
}

export function GardenKitten({ host, actor, puppy, scene }: Props) {
  const still = useFlowPaused()
  const root = React.useRef<HTMLDivElement>(null)
  React.useEffect(() => {
    if (!root.current || !actor.current) return
    const life = startKittenLife(root.current, host, actor.current, puppy, still)
    scene.current = life
    return () => {
      scene.current = undefined
      life.destroy()
    }
  }, [host, actor, puppy, scene, still])
  // A sibling of the dog, never a canvas node. All drawing and particles
  // share one click-through plane outside the zoomed and exported content.
  return <div ref={root} className="garden-kitten" data-still={still || undefined} aria-hidden="true">
    <svg className="kitten-scratch" preserveAspectRatio="none" viewBox="0 0 20 100" fill="none">
      {['M9 0 C6 30 14 53 9 100', 'M9 0 C6 30 14 53 9 100', 'M12 1 C10 28 18 49 12 95'].map((d, i) =>
        <path key={i} d={d} pathLength="1" vectorEffect="non-scaling-stroke" strokeLinecap="round"
          stroke={['#713b50aa', '#fff7dd', '#ffcfac'][i]} strokeWidth={[3, 1.35, .85][i]} />)}
    </svg>
    <div data-kitten="" hidden>
      <div className="kitten-facing">
        <div className="kitten-body">
          <span className="kitten-drawing"><KittenSprite pose="rest" /></span>
          <span className="kitten-drawing"><KittenSprite pose="startled" /></span>
          <span className="kitten-drawing"><KittenSprite pose="jump" /></span>
          <span className="kitten-drawing"><KittenSprite pose="cuddle" /></span>
        </div>
        <Trinkets />
      </div>
    </div>
  </div>
}
