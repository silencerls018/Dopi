import React from 'react'
import { useConnectionStyle, useFilmInteraction } from '../connectionHighlightPreference'
import { useFlowPaused } from '../useFlowPaused'
import type { PetFrame } from './petFrames'
import type { PetPose } from './PetSprite'

const poses = {
  spark: 'flail', reach: 'reachOut', catch: 'brace', stroke: 'heart', release: 'reachOut',
} as const satisfies Record<string, PetPose>
export type PlasmaPose = keyof typeof poses

// A toy can be set down for a moment. A visit, a run, a performance or a
// real work pose already owns the hands and the character's position.
export function petFreeForKitten(frame: PetFrame) {
  return !frame.menu && !frame.work && !frame.look && !frame.visit && !frame.peek && !frame.rim &&
    !frame.knock && !frame.running && !frame.trick && !frame.story && !frame.souvenir &&
    !frame.playingWithGift && !frame.sleeping && frame.pose !== 'walk' && frame.pose !== 'sleep' &&
    (frame.pose !== 'land' || !!frame.pastime) && frame.pose !== 'bunnyNap'
}

export function usePetPlasma(actor: React.RefObject<HTMLButtonElement>, frame: PetFrame, available: boolean) {
  const film = useConnectionStyle() === 'plasmaFilm'
  const interactive = useFilmInteraction()
  const paused = useFlowPaused()
  const ready = film && interactive && available && !paused && petFreeForKitten(frame)
  const [action, setAction] = React.useState<PlasmaPose>()
  React.useLayoutEffect(() => {
    const target = actor.current
    if (!target || !ready) { setAction(undefined); return }
    let timeout = 0
    const clear = () => {
      window.clearTimeout(timeout)
      setAction(undefined)
    }
    const react = (event: Event) => {
      const pose = (event as CustomEvent<{ pose: PlasmaPose | 'idle' }>).detail?.pose
      if (!pose || pose === 'idle' || !Object.hasOwn(poses, pose) || document.hidden || target.closest('[inert], [hidden]')) {
        clear()
        return
      }
      window.clearTimeout(timeout)
      setAction(pose)
      // A disappearing connection or a suspended tab cannot keep the actor
      // in a borrowed pose. Normally the scene sends an explicit idle beat.
      timeout = window.setTimeout(clear, 6000)
    }
    target.addEventListener('dopi:plasma-pet', react)
    target.addEventListener('pointerdown', clear)
    document.addEventListener('visibilitychange', clear)
    return () => {
      window.clearTimeout(timeout)
      target.removeEventListener('dopi:plasma-pet', react)
      target.removeEventListener('pointerdown', clear)
      document.removeEventListener('visibilitychange', clear)
    }
  }, [actor, ready])
  const pose = ready ? action : undefined
  return { ready, pose, sprite: pose && poses[pose] }
}
