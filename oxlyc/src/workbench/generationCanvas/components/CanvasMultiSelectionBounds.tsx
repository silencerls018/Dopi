import React from 'react'
import { useNodeVisualTagMenu } from '../nodes/NodeVisualTagMenu'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { useTranslation } from 'react-i18next'
import { uiText } from '../../../../electron/i18n/uiText'
import { IconPlus } from '../../../vendor/tablerIcons'
import { showInfoToast } from '../../../utils/showInfoToast'
import { useNodeConnectionDrag } from '../nodes/useNodeConnectionDrag'

type Bounds = { minX: number; minY: number; width: number; height: number }

// Keep both + buttons below the cards. If one hits a node's drag target or
// reference rail, move it just past that control on the same selection edge.
function placePorts(frame: HTMLDivElement, zoom: number) {
  const box = frame.getBoundingClientRect()
  const stage = frame.closest('.generation-canvas-v2__stage')?.getBoundingClientRect()
  const top = Math.max(box.top, stage?.top ?? 0)
  const bottom = Math.min(box.bottom, stage?.bottom ?? innerHeight)
  const center = (top + bottom) / 2
  const ports = frame.querySelectorAll<HTMLElement>('[data-selection-connection]')
  const positions = Array.from(ports, port => {
    const rect = port.getBoundingClientRect()
    const x = rect.left + rect.width / 2
    const radius = rect.height / 2
    function freeSpot(direction: number) {
      let y = center
      for (let i = 0; i < 6 && y >= top + radius && y <= bottom - radius; i++) {
        let hit: Element | null = null
        const inset = radius * 0.75
        for (const dy of [0, -inset, inset]) {
          for (const dx of [0, -inset, inset]) {
            const el = document.elementFromPoint(x + dx, y + dy)
            if (el?.closest('[data-node-id], button, [role="toolbar"], input') && !port.contains(el)) {
              hit = el.closest('button, .node-prompt-reference-rail, [role="toolbar"]') ?? el
              break
            }
          }
          if (hit) break
        }
        if (!hit) return y
        const obstacle = hit.getBoundingClientRect()
        y = direction < 0 ? obstacle.top - radius - 1 : obstacle.bottom + radius + 1
      }
      return null
    }
    const above = freeSpot(-1)
    if (above === center) return center
    const below = freeSpot(1)
    if (above === null || below === null) return above ?? below ?? center
    return center - above < below - center ? above : below
  })
  ports.forEach((port, i) => {
    const offset = (positions[i] - box.top - box.height / 2) / zoom
    port.style.top = `calc(50% + ${offset}px)`
  })
}

export function CanvasMultiSelectionBounds({
  bounds,
  selectedNodeIds,
  padding,
  disabled,
  appearing,
  onPointerDown,
}: {
  bounds: Bounds | null
  selectedNodeIds: string[]
  padding: number
  disabled: boolean
  appearing?: boolean
  onPointerDown: React.PointerEventHandler<HTMLDivElement>
}): JSX.Element | null {
  useTranslation()
  const menu = useNodeVisualTagMenu({ nodeIds: selectedNodeIds, disabled })
  const startDrag = useNodeConnectionDrag(selectedNodeIds[0] || '', side =>
    showInfoToast(uiText(side === 'right' ? 'dragToConnectTheSelectedNodesToA' : 'dragToConnectASourceToTheSelected')))
  const frame = React.useRef<HTMLDivElement>(null)
  const active = !disabled && selectedNodeIds.length > 1
  const zoom = useGenerationCanvasStore(state => active ? state.canvasZoom || 1 : 1)
  const offset = useGenerationCanvasStore(state => active ? state.canvasOffset : null)
  // Keep the original 30px at 100%, with a 24px floor in overview.
  const diameter = Math.max(24, Math.min(30, 30 * zoom)) / zoom
  const outset = Math.max(0, diameter / 2 + 1 - padding)
  React.useLayoutEffect(() => {
    const el = frame.current
    if (!active || !el) return
    // Measure after the canvas camera and node mounts have settled.
    let raf = 0
    const align = () => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(() => placePorts(el, zoom))
    }
    align()
    window.addEventListener('resize', align)
    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('resize', align)
    }
  }, [active, bounds, offset, zoom, appearing])
  if (!bounds || selectedNodeIds.length <= 1) return null
  return (
    <>
      <div ref={frame} className="generation-canvas-v2__selection-bounds"
        style={{
          transform: `translate(${Math.round(bounds.minX - padding)}px, ${Math.round(bounds.minY - padding)}px)`,
          width: Math.round(bounds.width + padding * 2),
          height: Math.round(bounds.height + padding * 2),
        }}
        onPointerDown={onPointerDown}
        onContextMenu={menu.onContextMenu}
      >
        {!disabled && (['left', 'right'] as const).map(side => (
          <button key={side} type="button" data-selection-connection={side}
            className="generation-canvas-v2__selection-connection cursor-crosshair"
            style={{ width: diameter, height: diameter, [side]: -diameter / 2 - outset }}
            aria-label={uiText(side === 'right' ? 'connectSelectedOutputs' : 'connectSelectedInputs')}
            title={uiText(side === 'right' ? 'dragToConnectTheSelectedNodesToA' : 'dragToConnectASourceToTheSelected')}
            onPointerDown={event => startDrag(event, side)}
            onClick={event => {
              event.stopPropagation()
              if (event.detail === 0) useGenerationCanvasStore.getState().startConnection(selectedNodeIds[0], side)
            }}
            onContextMenu={event => { event.preventDefault(); event.stopPropagation() }}
          >
            <IconPlus size={diameter * 0.55} aria-hidden />
          </button>
        ))}
      </div>
      {menu.menu}
    </>
  )
}
