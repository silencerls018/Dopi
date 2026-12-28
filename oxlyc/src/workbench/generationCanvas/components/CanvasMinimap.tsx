// 画布缩略导航图（C1，2026-06-14，按获批样张）。右下角小窗：所有节点按内容 bbox 等比缩放成
// 小矩形（选中=oxlyc-accent），叠一个当前视口取景框；点击/拖拽 → 把视口中心跳到对应画布点。
// 仅在节点数 >= MINIMAP_MIN_NODES 时出现（小图全可见，minimap 是噪声，密度优先 R2）。
import React from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '../../../utils/cn'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { getNodeSize } from './generationCanvasGeometry'
import { CanvasMinimapRaster } from './CanvasMinimapRaster'
import { createMinimapGeometrySelector, type MinimapRect } from './canvasMinimapGeometry'

export const MINIMAP_MIN_NODES = 6
const MAP_W = 180
const MAP_H = 120
const MAP_PAD = 10

type MapGeometry = { minX: number; minY: number; scale: number; padX: number; padY: number }
type MapDrag = { pointerId: number; geometry: MapGeometry; rect: DOMRect }

type CanvasMinimapProps = {
  nodes: GenerationCanvasNode[]
  selectedIds: Set<string>
  newNodeIds?: ReadonlySet<string>
  zoom: number
  offset: { x: number; y: number }
  stageSize: { width: number; height: number }
  /** 把视口中心跳到该画布坐标（即时，不走动画——拖拽要跟手）。 */
  onJumpToCanvasPoint: (point: { x: number; y: number }) => void
}

// Only the outlines change as the user sees each new node. Keep them separate
// from the cached bitmap and share one SVG path across the entire batch.
const NewNodeMarkers = React.memo(function NewNodeMarkers({
  rectangles, minX, minY, scale, padX, padY,
}: MapGeometry & { rectangles: MinimapRect[] }) {
  const tiny: { x: number; y: number }[] = []
  const path = rectangles.map(rect => {
    const x = Math.round((rect.x - minX) * scale + padX) - 2
    const y = Math.round((rect.y - minY) * scale + padY) - 2
    const w = Math.max(3, Math.round(rect.width * scale))
    const h = Math.max(3, Math.round(rect.height * scale))
    // At thumbnail scale a dense batch would paint the whole map solid.
    // Share a ring per small area, anchored at an actual node for navigation.
    if (w <= 6 && h <= 6) {
      // Even with frozen drag geometry, at most 18 × 12 anchors fit here.
      if (x < 0 || y < 0 || x >= MAP_W || y >= MAP_H) return ''
      if (tiny.some(p => Math.abs(p.x - x) < 10 && Math.abs(p.y - y) < 10)) return ''
      tiny.push({ x, y })
    }
    return `M${x + 2} ${y}h${w}q2 0 2 2v${h}q0 2 -2 2h-${w}q-2 0 -2 -2v-${h}q0 -2 2 -2Z`
  }).join('')
  return (
    <svg aria-hidden="true" data-minimap-new-count={rectangles.length}
      width={MAP_W} height={MAP_H} fill="none" strokeLinejoin="round"
      style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>
      <path d={path} stroke="var(--oxlyc-paper)" strokeWidth={3.5} />
      <path d={path} stroke="var(--oxlyc-accent)" strokeWidth={1.75} />
    </svg>
  )
})

export const CanvasMinimap = React.memo(function CanvasMinimap({
  nodes,
  selectedIds,
  newNodeIds,
  zoom,
  offset,
  stageSize,
  onJumpToCanvasPoint,
}: CanvasMinimapProps): React.JSX.Element | null {
  const { t } = useTranslation()
  const selectGeometry = React.useMemo(createMinimapGeometrySelector, [])
  const rectangles = React.useMemo(() => selectGeometry(nodes), [nodes, selectGeometry])
  const newRectangles = React.useMemo(
    () => newNodeIds?.size ? rectangles.filter(rect => newNodeIds.has(rect.id)) : [],
    [rectangles, newNodeIds],
  )
  const [rasterSupported, setRasterSupported] = React.useState(true)
  const disableRaster = React.useCallback(() => setRasterSupported(false), [])
  const draggingRef = React.useRef<MapDrag | null>(null)
  const [dragGeometry, setDragGeometry] = React.useState<MapGeometry | null>(null)
  const innerRef = React.useRef<HTMLDivElement>(null)
  const endDrag = React.useCallback(() => {
    draggingRef.current = null
    setDragGeometry(null)
  }, [])
  React.useEffect(() => {
    window.addEventListener('blur', endDrag)
    return () => window.removeEventListener('blur', endDrag)
  }, [endDrag])

  // P0-D 平移性能：节点 bbox 与 offset 无关，拆出按 [nodes] memo → 平移时不再每帧遍历全部节点。
  const nodeBbox = React.useMemo(() => {
    if (rectangles.length < MINIMAP_MIN_NODES) return null
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    for (const rect of rectangles) {
      minX = Math.min(minX, rect.x)
      minY = Math.min(minY, rect.y)
      maxX = Math.max(maxX, rect.x + rect.width)
      maxY = Math.max(maxY, rect.y + rect.height)
    }
    return { minX, minY, maxX, maxY }
  }, [rectangles])

  const liveGeometry = React.useMemo(() => {
    if (!nodeBbox) return null
    let { minX, minY, maxX, maxY } = nodeBbox
    // 把当前视口也并入 bbox，保证取景框始终落在图内（即便平移到了节点外的空白）
    if (stageSize.width > 0 && zoom > 0) {
      minX = Math.min(minX, -offset.x / zoom)
      minY = Math.min(minY, -offset.y / zoom)
      maxX = Math.max(maxX, (-offset.x + stageSize.width) / zoom)
      maxY = Math.max(maxY, (-offset.y + stageSize.height) / zoom)
    }
    const contentW = Math.max(1, maxX - minX)
    const contentH = Math.max(1, maxY - minY)
    const scale = Math.min((MAP_W - MAP_PAD * 2) / contentW, (MAP_H - MAP_PAD * 2) / contentH)
    // 内容在 map 内居中的偏移
    const padX = (MAP_W - contentW * scale) / 2
    const padY = (MAP_H - contentH * scale) / 2
    return { minX, minY, scale, padX, padY }
  }, [nodeBbox, offset.x, offset.y, stageSize.width, stageSize.height, zoom])

  // Navigation changes the viewport, which changes liveGeometry. Freeze both the
  // drawing and inverse transform until release so dragging cannot amplify itself.
  const geometry = dragGeometry ?? liveGeometry

  const jumpFromClient = React.useCallback(
    (clientX: number, clientY: number) => {
      const drag = draggingRef.current
      if (!drag || drag.rect.width <= 0 || drag.rect.height <= 0) return
      const { geometry, rect } = drag
      // Pointer capture keeps delivering events outside the map. Clamp to the
      // drawn content, including the letterboxed axis, before inverse projection.
      const mx = Math.max(geometry.padX, Math.min(MAP_W - geometry.padX, (clientX - rect.left) * MAP_W / rect.width))
      const my = Math.max(geometry.padY, Math.min(MAP_H - geometry.padY, (clientY - rect.top) * MAP_H / rect.height))
      const canvasX = (mx - geometry.padX) / geometry.scale + geometry.minX
      const canvasY = (my - geometry.padY) / geometry.scale + geometry.minY
      if (!Number.isFinite(canvasX) || !Number.isFinite(canvasY)) return
      onJumpToCanvasPoint({ x: canvasX, y: canvasY })
    },
    [onJumpToCanvasPoint],
  )

  if (!geometry) return null

  const toMap = (x: number, y: number) => ({
    left: (x - geometry.minX) * geometry.scale + geometry.padX,
    top: (y - geometry.minY) * geometry.scale + geometry.padY,
  })

  const viewLeftCanvas = -offset.x / (zoom || 1)
  const viewTopCanvas = -offset.y / (zoom || 1)
  const viewTL = toMap(viewLeftCanvas, viewTopCanvas)
  const viewW = (stageSize.width / (zoom || 1)) * geometry.scale
  const viewH = (stageSize.height / (zoom || 1)) * geometry.scale

  return (
    <div
      className={cn(
        'generation-canvas-v2__minimap',
        'relative overflow-hidden pointer-events-auto',
        'border border-oxlyc-line rounded-oxlyc bg-oxlyc-paper/95 shadow-oxlyc-md',
      )}
      style={{ width: MAP_W, height: MAP_H, touchAction: 'none' }}
      aria-label={t('generationCommon.canvas.minimapAria')}
      onPointerDown={(event) => {
        event.stopPropagation()
        if (event.button !== 0 || draggingRef.current || !innerRef.current) return
        event.preventDefault()
        draggingRef.current = { pointerId: event.pointerId, geometry, rect: innerRef.current.getBoundingClientRect() }
        setDragGeometry(geometry)
        jumpFromClient(event.clientX, event.clientY) // 先跳转，再尝试捕获（捕获失败不该吞掉跳转）
        try {
          event.currentTarget.setPointerCapture(event.pointerId)
        } catch {
          /* 无活动指针时忽略 */
        }
      }}
      onPointerMove={(event) => {
        if (draggingRef.current?.pointerId !== event.pointerId) return
        if (event.pointerType === 'mouse' && (event.buttons & 1) === 0) { endDrag(); return }
        jumpFromClient(event.clientX, event.clientY)
      }}
      onPointerUp={(event) => {
        if (draggingRef.current?.pointerId !== event.pointerId) return
        endDrag()
        if (
          typeof event.currentTarget.releasePointerCapture === 'function' &&
          event.currentTarget.hasPointerCapture?.(event.pointerId)
        ) {
          event.currentTarget.releasePointerCapture(event.pointerId)
        }
      }}
      onPointerCancel={(event) => { if (draggingRef.current?.pointerId === event.pointerId) endDrag() }}
      onLostPointerCapture={(event) => { if (draggingRef.current?.pointerId === event.pointerId) endDrag() }}
    >
      <div ref={innerRef} className="relative w-full h-full cursor-pointer" data-minimap-node-count={nodes.length}>
        {rasterSupported ? (
          <CanvasMinimapRaster rectangles={rectangles} selectedIds={selectedIds} width={MAP_W} height={MAP_H}
            {...geometry} onUnavailable={disableRaster} />
        ) : nodes.map((node) => {
          const size = getNodeSize(node)
          const pos = toMap(node.position.x, node.position.y)
          return (
            <div
              key={node.id}
              className={cn(
                'absolute rounded-oxlyc-sm',
                // 纸色描边 = 相邻/重叠的小方块之间留一道缝，避免同色方块糊成一团（用户报「粘连」）。
                'ring-1 ring-oxlyc-paper',
                selectedIds.has(node.id) ? 'bg-oxlyc-accent' : 'bg-oxlyc-ink-30',
              )}
              style={{
                left: pos.left,
                top: pos.top,
                width: Math.max(3, size.width * geometry.scale),
                height: Math.max(3, size.height * geometry.scale),
              }}
            />
          )
        })}
        {newRectangles.length > 0 && <NewNodeMarkers rectangles={newRectangles} {...geometry} />}
        <div
          className="absolute border border-oxlyc-accent rounded-oxlyc-sm bg-oxlyc-accent-soft/30 pointer-events-none"
          style={{ left: viewTL.left, top: viewTL.top, width: Math.max(4, viewW), height: Math.max(4, viewH) }}
        />
      </div>
    </div>
  )
})
