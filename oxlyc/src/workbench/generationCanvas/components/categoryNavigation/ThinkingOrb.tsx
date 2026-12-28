import React from 'react'
import { OxlycColorSchemeContext } from '../../../../theme/colorScheme'
import { ORB_STYLES, orbDots, sizeDotScale } from './thinkingOrbs.js'

/** A small, local renderer for the point geometry supplied in thinking-orbs.html. */
export function ThinkingOrb({ styleIndex, active, selected }: { styleIndex: number; active: boolean; selected: boolean }): React.JSX.Element {
  const canvas = React.useRef<HTMLCanvasElement>(null)
  const elapsed = React.useRef(0)
  const colorScheme = React.useContext(OxlycColorSchemeContext)?.colorScheme
  React.useEffect(() => {
    const element = canvas.current
    const context = element?.getContext('2d')
    if (!element || !context) return
    let size = 0
    let color = ''
    const reduced = matchMedia('(prefers-reduced-motion: reduce)')
    let frame = 0, timer = 0, previous = 0, visible = true
    const draw = () => {
      if (!size) return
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
      // Hover, selection and theme changes resync this effect. Read the color
      // here and after the transition, not during every frame of a canvas edit.
      color = getComputedStyle(element).color
      draw()
      if ((active || selected) && visible && !document.hidden && !reduced.matches) {
        // Let the opacity transition settle before starting its loop.
        timer = window.setTimeout(() => {
          color = getComputedStyle(element).color
          frame = requestAnimationFrame(loop)
        }, 400)
      }
    }
    const resize = () => {
      // Paint at the toolbar's actual size so compact orbs keep distinct points.
      const width = element.clientWidth
      if (!width) return
      const pixels = Math.round(width * Math.min(window.devicePixelRatio || 1, 2))
      if (width === size && element.width === pixels) return
      size = width
      if (element.width !== pixels || element.height !== pixels) {
        element.width = element.height = pixels
      }
      context.setTransform(pixels / size, 0, 0, pixels / size, 0, 0)
      sync()
    }
    // Parent theme providers finish applying the root colors after this effect mounts.
    const initialPaint = requestAnimationFrame(resize)
    const resizeObserver = new ResizeObserver(resize)
    resizeObserver.observe(element)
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
      cancelAnimationFrame(initialPaint)
      observer.disconnect()
      resizeObserver.disconnect()
      document.removeEventListener('visibilitychange', sync)
      reduced.removeEventListener('change', sync)
    }
  }, [active, selected, styleIndex, colorScheme])
  return <canvas ref={canvas} className="canvas-category-orb" aria-hidden="true" data-orb-style={ORB_STYLES[styleIndex].id} />
}
