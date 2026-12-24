import React from 'react'

type DockMetrics = {
  tools: number
  side: number
  orb: number
  orbHeight: number
  touch: boolean
}

const initial: DockMetrics = { tools: 0, side: 0, orb: 0, orbHeight: 0, touch: false }

// The scene rail never participates in these measurements. Adding a page arrow
// or selecting a longer episode label must not change the space we grant it.
export function canvasNavigationLayout(width: number, readOnly: boolean, metrics: DockMetrics) {
  const inset = width < 280 ? 6 : width < 360 ? 8 : 16
  const content = width - inset * 2
  const orb = metrics.orb > 0
  const [zoomLimit, sideLimit, fullLimit] = readOnly
    ? [315, 435, 512]
    : metrics.touch ? [570, 855, 1120] : [470, 765, 974]
  const tiny = width < zoomLimit
  const groupSide = !orb && width < sideLimit
  const compact = groupSide || (!orb && width < fullLimit)
  const sideAboveOrb = orb && width <= 520
  const sideSpace = groupSide || sideAboveOrb ? 0 : metrics.side + 8
  const orbOnTop = orb && content - sideSpace - metrics.orb - 8 < 270
  const offset = orb && !orbOnTop ? metrics.orb + 8 : 0
  // 1px border + 4px padding on each side. The divider occupies 15px
  // including margins and two 2px gaps. The orb board has its own zoom tools.
  const toolsSpace = orb ? 0 : metrics.tools + 15
  return {
    compact, tiny, groupSide, orb, orbOnTop,
    left: inset + offset,
    right: inset,
    sideBottom: sideAboveOrb ? (metrics.touch ? 82 : 72) + metrics.orbHeight : 12,
    availableWidth: Math.max(0, content - offset - sideSpace - 10 - toolsSpace),
  }
}

export function useCanvasNavigationDock(width: number, readOnly: boolean) {
  const toolsRef = React.useRef<HTMLDivElement>(null)
  const sideRef = React.useRef<HTMLDivElement>(null)
  const [metrics, setMetrics] = React.useState(initial)
  const layout = canvasNavigationLayout(width, readOnly, metrics)

  React.useLayoutEffect(() => {
    const tools = toolsRef.current
    const side = sideRef.current
    const main = tools?.closest('.generation-canvas-v2__main')
    if (!tools || !side || !main || typeof ResizeObserver === 'undefined') return
    let board: HTMLElement | null = null
    const pointer = window.matchMedia('(pointer: coarse)')
    const measure = () => {
      const next = {
        tools: tools.offsetWidth, side: side.offsetWidth,
        orb: board?.offsetWidth ?? 0, orbHeight: board?.offsetHeight ?? 0,
        touch: pointer.matches,
      }
      setMetrics(old => old.tools === next.tools && old.side === next.side &&
        old.orb === next.orb && old.orbHeight === next.orbHeight && old.touch === next.touch ? old : next)
    }
    const resize = new ResizeObserver(measure)
    resize.observe(tools)
    resize.observe(side)
    // CategorySession mounts the results/audio board as a sibling. Observe
    // just those children, never the changing nodes inside the canvas stage.
    const findBoard = () => {
      const next = main.querySelector<HTMLElement>(':scope > [data-canvas-orb-board] .orb-board-controls')
      if (board === next) return
      if (board) resize.unobserve(board)
      board = next
      if (board) resize.observe(board)
      measure()
    }
    const children = new MutationObserver(findBoard)
    children.observe(main, { childList: true })
    findBoard()
    measure()
    return () => {
      children.disconnect()
      resize.disconnect()
    }
  }, [layout.groupSide])
  return { ...layout, toolsRef, sideRef }
}
