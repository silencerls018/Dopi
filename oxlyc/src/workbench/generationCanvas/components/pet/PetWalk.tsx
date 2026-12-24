import React from 'react'
import { currentStride } from './petGait'
import { walkPainter } from './petWalkArt'
import { MAX_DETAIL, watchPetResolution } from './petResolution'
import { RIG_SIZE } from './petSkin'
import type { WorkDrawing } from './petWorkAtlas'

// Separate from the portrait mesh. Walking only needs a few clipped draw
// calls, so even lightweight mode can use the same feet and timing.
export function PetWalk({ sheet, x, y, work, lightweight }: {
  sheet: string; x: number; y: number; work?: WorkDrawing; lightweight: boolean
}) {
  const ref = React.useRef<HTMLCanvasElement>(null)
  React.useLayoutEffect(() => {
    const canvas = ref.current
    const actor = canvas?.closest<HTMLElement>('[data-canvas-pet]')
    const ctx = canvas?.getContext('2d')
    if (!canvas || !actor || !ctx) return
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
    const image = work?.image ?? new Image()
    const layer = actor.closest<HTMLElement>('[data-pet-layer]')
    const signal = new AbortController()
    let frame = 0, last = -Infinity
    const resolution = watchPetResolution(actor, signal.signal, () => { last = -Infinity })
    let paint: ReturnType<typeof walkPainter> | undefined
    function stop() {
      cancelAnimationFrame(frame)
      frame = 0
    }
    const draw = (now: number) => {
      frame = 0
      if (!paint || reduced.matches || layer?.inert || layer?.hidden || document.hidden) return
      if (now - last >= (lightweight ? 39 : 15)) {
        const stride = currentStride(actor)
        if (stride) {
          last = now
          const width = resolution(MAX_DETAIL)
          if (canvas.width !== width) {
            canvas.width = width
            canvas.height = width * 12 / 11
          }
          const rain = actor.dataset.petScene === 'neonHarbor' && !work
          paint(ctx, stride, rain)
          if (rain) actor.style.setProperty('--pet-walk-rise', -stride.rise / 3.08 + 'px')
          if (!canvas.dataset.petRig) canvas.dataset.petRig = 'ready'
        }
      }
      frame = requestAnimationFrame(draw)
    }
    const sync = () => {
      stop()
      if (reduced.matches) canvas.dataset.petRig = ''
      if (document.hidden || reduced.matches || layer?.inert || layer?.hidden || !image.naturalWidth) return
      paint ??= walkPainter(image, x, y, work?.outfit)
      frame = requestAnimationFrame(draw)
    }
    const options = { signal: signal.signal }
    const change = new MutationObserver(sync)
    if (layer) change.observe(layer, { attributeFilter: ['inert', 'hidden'] })
    reduced.addEventListener('change', sync, options)
    document.addEventListener('visibilitychange', sync, options)
    canvas.addEventListener('contextlost', () => { stop(); canvas.dataset.petRig = '' }, options)
    canvas.addEventListener('contextrestored', sync, options)
    if (!work) {
      image.addEventListener('load', sync, options)
      image.src = sheet
    }
    sync()
    return () => {
      signal.abort()
      change.disconnect()
      stop()
      actor.style.removeProperty('--pet-walk-rise')
      canvas.dataset.petRig = ''
    }
  }, [sheet, x, y, work, lightweight])
  return <canvas ref={ref} className="pet-walk" data-pet-rig="" width={RIG_SIZE} height={RIG_SIZE * 12 / 11} />
}
