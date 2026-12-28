import React from 'react'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'

type Placement = {
  anchorRef: React.RefObject<HTMLDivElement | null>
  canvasZoom: number
  shiftX: number
}

/**
 * composer 的视口定位总闸：连接侧固定在节点下方，只做横向夹取，避免宽面板溢出视口。
 * 下方空间不足时允许画布滚动/平移解决，不再把编辑面板突然翻到主体上方。
 */
export function useComposerViewportPlacement(input: {
  node: GenerationCanvasNode
  visualSize: { width: number; height: number }
  inline?: boolean
  sideOutset?: number
}): Placement {
  const { node, visualSize, inline, sideOutset = 0 } = input
  const canvasZoom = useGenerationCanvasStore((state) => inline ? 1 : state.canvasZoom)
  const canvasOffset = useGenerationCanvasStore((state) => inline ? null : state.canvasOffset)
  const anchorRef = React.useRef<HTMLDivElement>(null)
  const [shiftX, setShiftX] = React.useState(0)

  React.useLayoutEffect(() => {
    if (inline) return
    const anchor = anchorRef.current
    const stage = anchor?.closest('.generation-canvas-v2__stage')
    const nodeEl = anchor?.parentElement
    if (!anchor || !stage || !nodeEl) return
    const recompute = () => {
      const stageRect = stage.getBoundingClientRect()
      const nodeRect = nodeEl.getBoundingClientRect()
      const margin = 12 + sideOutset
      if (sideOutset) anchor.style.setProperty('--composer-available-width', `${Math.max(1, stageRect.width - margin * 2)}px`)
      // Audio forms scroll within the remaining space below the node. Keep the
      // attachment side stable while ensuring their generate action is reachable.
      anchor.style.setProperty('--composer-available-height', `${Math.max(120, stageRect.bottom - anchor.getBoundingClientRect().top - margin)}px`)
      const cardScreenWidth = anchor.offsetWidth
      const centerX = nodeRect.left + nodeRect.width / 2
      const wouldLeft = centerX - cardScreenWidth / 2
      const wouldRight = centerX + cardScreenWidth / 2
      const minLeft = stageRect.left + margin
      const maxRight = stageRect.right - margin
      let nextShiftX = 0
      if (wouldRight > maxRight) nextShiftX = maxRight - wouldRight
      if (wouldLeft + nextShiftX < minLeft) nextShiftX = minLeft - wouldLeft
      setShiftX(Math.round(nextShiftX))
    }

    const resizeObserver = new ResizeObserver(recompute)
    resizeObserver.observe(anchor)
    resizeObserver.observe(stage)
    recompute()
    return () => {
      resizeObserver.disconnect()
    }
  }, [
    inline,
    sideOutset,
    canvasOffset,
    canvasZoom,
    node.position?.x,
    node.position?.y,
    node.result?.url,
    visualSize.height,
    visualSize.width,
  ])

  return { anchorRef, canvasZoom, shiftX }
}
