import { useContext, useLayoutEffect, useRef } from 'react'
import { OxlycColorSchemeContext } from '../../../../theme/colorScheme'
import { canvasThemeMotion } from '../canvasThemePreference'
import { useFlowPaused } from '../useFlowPaused'
import { createSilk } from './categorySilk'

/** Measure only when the strip changes, never in the animation loop. */
export function CategoryFlow({ activeId, categories }: { activeId: string; categories: readonly { id: string }[] }) {
  const ref = useRef<HTMLDivElement>(null)
  const position = useRef<number | null>(null)
  const time = useRef(0)
  const refresh = useRef<(() => void) | null>(null)
  const motion = canvasThemeMotion.useValue()
  const paused = useFlowPaused()
  const moving = motion && !paused
  const scheme = useContext(OxlycColorSchemeContext)?.colorScheme

  useLayoutEffect(() => {
    const layer = ref.current
    const items = layer?.parentElement?.querySelector<HTMLElement>('.canvas-category-items')
    const ribbon = layer?.querySelector<HTMLCanvasElement>('.category-flow__ribbon')
    const orbit = layer?.querySelector<HTMLCanvasElement>('.category-flow__current canvas')
    const pin = layer?.querySelector<HTMLElement>('.category-flow__pin')
    if (!layer || !items || !ribbon || !orbit || !pin) return
    const workspace = layer.closest('.workbench-shell__workspace')
    let paint: ReturnType<typeof createSilk>
    let target: number | null = null
    let frame = 0, previous = 0, visible = false
    let lastCenter: number | null = null
    const render = () => {
      if (position.current !== null && position.current !== lastCenter) {
        layer.style.setProperty('--category-center', position.current + 'px')
        lastCenter = position.current
      }
      pin.style.transform = `translateY(${2 * Math.sin(time.current * .76)}px)`
      paint?.(time.current, position.current)
    }
    const measure = (animate = false) => {
      const orb = items.querySelector<HTMLElement>('.canvas-category-item[aria-pressed=true] .canvas-category-orb')
      const box = orb?.getBoundingClientRect()
      const bounds = layer.getBoundingClientRect()
      const viewport = items.getBoundingClientRect()
      const x = box ? box.left + box.width / 2 : -Infinity
      const within = bounds.width > 0 && x >= viewport.left && x <= viewport.right
      target = within ? (x - bounds.left) * layer.offsetWidth / bounds.width : null
      if (!animate || !frame || position.current === null || target === null) position.current = target
      layer.toggleAttribute('data-located', within)
      render()
    }
    const tick = (now: number) => {
      frame = requestAnimationFrame(tick)
      if (now - previous < 31) return
      const dt = Math.min(.08, (now - previous) / 1000)
      previous = now
      time.current += dt
      if (target !== null && position.current !== null) {
        const delta = target - position.current
        position.current = Math.abs(delta) < .05 ? target : position.current + delta * (1 - Math.exp(-dt * 9))
      }
      render()
    }
    const sync = () => {
      const run = paint && moving && visible && !document.hidden && workspace?.getAttribute('aria-hidden') !== 'true'
      if (run && !frame) {
        previous = performance.now()
        frame = requestAnimationFrame(tick)
      } else if (!run && frame) {
        cancelAnimationFrame(frame)
        frame = 0
      }
    }
    const resize = () => {
      paint = createSilk(ribbon, orbit, (scheme ?? document.documentElement.dataset.mantineColorScheme) === 'dark')
      measure()
      sync()
    }
    const align = () => measure()
    refresh.current = () => measure(true)
    resize()
    const sizes = new ResizeObserver(resize)
    sizes.observe(layer)
    const buttons = new ResizeObserver(align)
    buttons.observe(items)
    for (const button of items.children) buttons.observe(button)
    const viewport = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting
      sync()
    })
    viewport.observe(layer)
    const visibility = new MutationObserver(sync)
    if (workspace) visibility.observe(workspace, { attributes: true, attributeFilter: ['aria-hidden'] })
    document.addEventListener('visibilitychange', sync)
    items.addEventListener('scroll', align, { passive: true })
    return () => {
      refresh.current = null
      cancelAnimationFrame(frame)
      visibility.disconnect()
      viewport.disconnect()
      sizes.disconnect()
      buttons.disconnect()
      document.removeEventListener('visibilitychange', sync)
      items.removeEventListener('scroll', align)
    }
  }, [moving, scheme, categories])

  useLayoutEffect(() => { refresh.current?.() }, [activeId])

  return <div ref={ref} className="category-flow" data-moving={moving} aria-hidden>
    <canvas className="category-flow__ribbon" />
    <div className="category-flow__current">
      <canvas />
      <span className="category-flow__pin" />
    </div>
  </div>
}
