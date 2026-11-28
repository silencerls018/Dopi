import React from 'react'
import { OxlycColorSchemeContext } from '../../../../theme/colorScheme'
import { ORB_STYLES, orbDots, sizeDotScale } from './thinkingOrbs.js'

/** A small, local renderer for the point geometry supplied in thinking-orbs.html. */
export function ThinkingOrb({ styleIndex, active, selected }: { styleIndex: number; active: boolean; selected: boolean }): JSX.Element {
  const canvas = React.useRef<HTMLCanvasElement>(null)
  const elapsed = React.useRef(0)
  const colorScheme = React.useContext(OxlycColorSchemeContext)?.colorScheme
  React.useEffect(() => {
    const element = canvas.current
    const context = element?.getContext('2d')
    if (!element || !context) return
    const size = 38, dpr = Math.min(window.devicePixelRatio || 1, 2)
    element.width = element.height = Math.round(size * dpr)
    context.setTransform(dpr, 0, 0, dpr, 0, 0)
    const reduced = matchMedia('(prefers-reduced-motion: reduce)')
    let frame = 0, timer = 0, previous = 0, visible = true
    const draw = () => {
      const color = getComputedStyle(element).color
      const period = ORB_STYLES[styleIndex].period
      context.clearRect(0, 0, size, size)
      for (const dot of orbDots(styleIndex, (elapsed.current / period + .14) % 1, size, sizeDotScale(size))) {
        context.globalAlpha = dot.a
        context.fillStyle = dot.accent ? '#e8853c' : color
        context.beginPath()
        context.arc(dot.x, dot.y, dot.r, 0, Math.PI * 2)
        context.fill()
      }
      context.globalAlpha = 1
    }
    const stop = () => {
      cancelAnimationFrame(frame)
      clearTimeout(timer)
      frame = timer = previous = 0
    }
    const loop = (now: number) => {
      frame = requestAnimationFrame(loop)
      if (!previous) { previous = now; return }
      if (now - previous < 1000 / 30) return
      // Selection stays gently animated even on hover, without changing its phase.
      elapsed.current += Math.min(now - previous, 80) / 1000 * (selected ? .25 : 1)
      previous = now
      draw()
    }
    const sync = () => {
      stop()
      draw()
      if ((active || selected) && visible && !document.hidden && !reduced.matches) {
        // Let the opacity transition settle before starting its loop.
        timer = window.setTimeout(() => { frame = requestAnimationFrame(loop) }, 400)
      }
    }
    sync()
    const observer = new IntersectionObserver(([entry]) => {
      if (visible === entry.isIntersecting) return
      visible = entry.isIntersecting
      sync()
    })
    observer.observe(element)
    document.addEventListener('visibilitychange', sync)
    reduced.addEventListener('change', sync)
    return () => {
      stop()
      observer.disconnect()
      document.removeEventListener('visibilitychange', sync)
      reduced.removeEventListener('change', sync)
    }
  }, [active, selected, styleIndex, colorScheme])
  return <canvas ref={canvas} className="canvas-category-orb" aria-hidden="true" data-orb-style={ORB_STYLES[styleIndex].id} />
}
