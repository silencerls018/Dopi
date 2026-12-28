import React from 'react'
import { useTranslation } from 'react-i18next'
import { IconScissors } from '@tabler/icons-react'
import type { GenerationCanvasEdge, GenerationCanvasNode } from '../model/generationCanvasTypes'
import { resolveNodeVisualSize } from '../nodes/nodeSizing'
import type { ConnectionAnchorSide } from '../store/canvasStoreTypes'
import { resolveCanvasEdgePreviewGeometry, shotDrawingPath } from './canvasDragPreview'
import { drawingSource } from './shotDrawingGraph'
import { CanvasEdgeRaster } from './CanvasEdgeRaster'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { isDecoratedStyle, linkAccent } from './connectionThemes'
import {
  connectionHighlightColorValue,
  connectionHighlightEnabled,
  useConnectionStyle,
  useConnectionHighlightColor,
} from './connectionHighlightPreference'

export type ActiveEdge = {
  id: string
  position?: { x: number; y: number }
}

type CanvasEdgeLayerProps = {
  edges: GenerationCanvasEdge[]
  nodeById: Map<string, GenerationCanvasNode>
  /** 当前缩放：断开按钮反缩放，保持恒定屏幕尺寸。 */
  zoom: number
  /** 视口裁剪：非空时只渲染两端任一在集内的边（虚拟化生效时由画布传入）；null = 渲染全部。 */
  visibleNodeIds: Set<string> | null
  /** 大图/远缩放时只画线条，延后标签、命中热区、端点等重 UI。 */
  lightweight?: boolean
  linkFocus?: boolean
  /** 当前选中的节点：点亮其关联边。 */
  selectedNodeIds: Set<string>
  activeEdge: ActiveEdge | null
  readOnly: boolean
  pendingConnectionSourceId: string
  pendingConnectionSourceSide: ConnectionAnchorSide
  pendingCursorPos: { x: number; y: number } | null
  onSetActiveEdge: (edge: ActiveEdge | null) => void
  onDisconnectEdge: (edgeId: string) => void
  getCanvasPointFromClientPoint: (clientX: number, clientY: number) => { x: number; y: number } | null
}

// 节点连接线层（贝塞尔路径 + 命中区 + 断开剪刀 + 待连预览）。从 GenerationCanvas.tsx 抽出。
// memo（P0-D）：平移不改本层 props（edges/nodeById/zoom 稳，offset 不传进来）→ 小/中图平移整层跳过；
// >50 节点时 visibleNodeIds 每帧变仍会重渲，但 edgeGeoms 已 memo 化故不重算 bezier。
//
// 连线不显示类型标签，也不提供类型切换；选中连线只显示断开按钮。
function CanvasEdgeLayer({
  edges,
  nodeById,
  zoom,
  visibleNodeIds,
  lightweight = false,
  linkFocus = false,
  selectedNodeIds,
  activeEdge,
  readOnly,
  pendingConnectionSourceId,
  pendingConnectionSourceSide,
  pendingCursorPos,
  onSetActiveEdge,
  onDisconnectEdge,
  getCanvasPointFromClientPoint,
}: CanvasEdgeLayerProps): React.JSX.Element {
  const { t } = useTranslation()
  const connectionHighlightColor = useConnectionHighlightColor()
  const art = useConnectionStyle()
  const highlightEnabled = linkFocus || connectionHighlightEnabled(connectionHighlightColor)
  const highlight = linkAccent(art, connectionHighlightColorValue(connectionHighlightColor, linkFocus))
  // Compare the real graph, not the culled render list. This also catches
  // the first connection, before there is a raster mounted to paint it.
  const graph = useGenerationCanvasStore(state => state.isReady && isDecoratedStyle(art) ? state.edges : null)
  const starts = React.useRef<Map<string, number>>(undefined)
  React.useLayoutEffect(() => {
    if (!graph) { starts.current = undefined; return }
    const previous = starts.current
    const now = performance.now()
    starts.current = new Map(graph.map(edge => [edge.id, previous ? previous.get(edge.id) ?? now : -Infinity]))
  }, [graph])
  const activeEdgeId = activeEdge?.id ?? null
  const tagScale = 1 / (zoom || 1)
  const arrowId = React.useId()
  const [rasterReady, setRasterReady] = React.useState(false)
  // P0-D 平移性能：边几何（bezier 路径 / 端点 / 中点）是节点坐标的纯函数，与 offset(平移)/zoom 无关。
  // 抽进 useMemo([edges, nodeById]) → 平移时不重算（即使外层因虚拟化 visibleNodeIds 变而重渲，
  // 也只重跑「裁剪过滤 + JSX」不再每帧重算 156 条 bezier 数学）。deps 仅在节点移动/连边增删时变。
  const edgeGeoms = React.useMemo(
    () =>
      edges
        .map((edge) => {
          const source = nodeById.get(edge.source)
          const target = nodeById.get(edge.target)
          if (!source || !target) return null
          // 锚点必须用「真实渲染尺寸」（卡片类固定宽 200/320…），不能用名义 node.size——否则
          // 起笔/落点会偏到节点框外（character-card 名义 300 实渲 200 → 连线飘在右侧 100px 外的根因）。
          const sourceSize = resolveNodeVisualSize(source)
          const targetSize = resolveNodeVisualSize(target)
          const from = { ...source.position, ...sourceSize }
          const to = { ...target.position, ...targetSize }
          const curve = resolveCanvasEdgePreviewGeometry(from, to)
          const drawing = drawingSource(edge)
          const { path, startX, startY, endX, endY } = curve
          const mode = edge.mode || 'reference'
          const midX = (startX + endX) / 2
          const midY = (startY + endY) / 2
          return {
            edge,
            source,
            target,
            sourceSize,
            targetSize,
            curve,
            endX,
            endY,
            midX,
            midY,
            drawing,
            path: drawing ? shotDrawingPath(from, to) : path,
            mode,
          }
        })
        .filter((geom): geom is NonNullable<typeof geom> => geom !== null),
    [edges, nodeById],
  )
  const paintEdges = React.useMemo(() => edgeGeoms
    .filter(({ edge, drawing }) => !drawing && (!visibleNodeIds || visibleNodeIds.has(edge.source) || visibleNodeIds.has(edge.target)))
    .map(({ edge, curve }) => {
      const active = activeEdgeId === edge.id
      const incident = selectedNodeIds.has(edge.source) || selectedNodeIds.has(edge.target)
      return { id: edge.id, curve, active, incident, dot: !lightweight || active || incident }
    }), [edgeGeoms, visibleNodeIds, activeEdgeId, selectedNodeIds, lightweight])
  const pending = React.useMemo(() => {
    if (!pendingConnectionSourceId || !pendingCursorPos) return []
    const { x: endX, y: endY } = pendingCursorPos
    const left = pendingConnectionSourceSide === 'left'
    const ids = selectedNodeIds.size > 1 && selectedNodeIds.has(pendingConnectionSourceId)
      ? [...selectedNodeIds] : [pendingConnectionSourceId]
    return ids.flatMap(id => {
      const node = nodeById.get(id)
      if (!node) return []
      const size = resolveNodeVisualSize(node)
      const startX = node.position.x + (left ? 0 : size.width)
      const startY = node.position.y + size.height / 2
      const bend = Math.max(40, Math.abs(endX - startX) * .45) * (left ? -1 : 1)
      // A connection pulled from an input has its output at the cursor.
      const curve = left ? { startX: endX, startY: endY, endX: startX, endY: startY, bend: -bend }
        : { startX, startY, endX, endY, bend }
      return [{ id, curve, active: false, incident: true,
        path: `M ${startX} ${startY} C ${startX + bend} ${startY}, ${endX - bend} ${endY}, ${endX} ${endY}` }]
    })
  }, [pendingConnectionSourceId, pendingConnectionSourceSide, pendingCursorPos, selectedNodeIds, nodeById])
  const illustratedPending = art === 'classic' ? undefined : pending
  return (
    <>
      {(paintEdges.length > 0 || !!illustratedPending?.length) &&
        <CanvasEdgeRaster edges={paintEdges} starts={starts} pending={illustratedPending} art={art} highlight={highlight} strong={highlightEnabled} onReady={setRasterReady} />}
      <svg
        className="generation-canvas-v2__edges"
        data-connection-style={art}
        data-raster-ready={rasterReady ? 'true' : undefined}
        style={
          {
            '--generation-connection-highlight': highlight,
            '--generation-edge-width': highlightEnabled ? '2px' : '1px',
            '--generation-active-edge-width': highlightEnabled ? '3px' : '1.5px',
          } as React.CSSProperties
        }
        aria-label={t('generationCommon.canvas.edge.aria')}
      >
        <defs>
          <marker id={arrowId} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5" markerHeight="5" orient="auto">
            <path fill="var(--oxlyc-accent)" d="M0 0 L10 5 L0 10 L2.5 5 Z" />
          </marker>
        </defs>
        {edgeGeoms.map(({ edge, source, target, sourceSize, targetSize, endX, endY, midX, midY, path, mode, drawing }) => {
          // 视口裁剪：两端都在可见集外的边不渲染（大图性能，B3）
          if (visibleNodeIds && !visibleNodeIds.has(edge.source) && !visibleNodeIds.has(edge.target)) return null
          const isActiveEdge = activeEdgeId === edge.id
          const isIncident = selectedNodeIds.has(edge.source) || selectedNodeIds.has(edge.target)
          const renderInteractiveEdge = !lightweight || isActiveEdge || isIncident
          return (
            <g
              key={edge.id}
              className="generation-canvas-v2__edge group/edge"
              data-mode={drawing ? undefined : mode}
              data-edge-id={drawing ? undefined : edge.id}
              data-drawing-arrow={drawing?.mode}
              data-waiting={drawing?.pending || undefined}
              data-source-id={edge.source}
              data-target-id={edge.target}
              data-source-x={source.position.x}
              data-source-y={source.position.y}
              data-source-width={sourceSize.width}
              data-source-height={sourceSize.height}
              data-target-x={target.position.x}
              data-target-y={target.position.y}
              data-target-width={targetSize.width}
              data-target-height={targetSize.height}
              data-active={isActiveEdge ? 'true' : undefined}
              data-incident={isIncident ? 'true' : undefined}
            >
              {drawing ? <g fill="none" strokeLinecap="round" pointerEvents="none" aria-hidden="true">
                <path d={path} stroke="var(--oxlyc-paper)" strokeWidth={5} opacity={.7} />
                <path d={path} stroke="var(--oxlyc-accent)" strokeWidth={isIncident ? 3 : 2.25}
                  strokeDasharray={drawing.pending ? '2 6' : drawing.mode === 'reuse' ? '9 6' : undefined}
                  markerEnd={'url(#' + arrowId + ')'} />
              </g> : <>
                <path className={`generation-canvas-v2__edge-path ${rasterReady ? 'hidden group-data-[dragging=true]/canvas:group-data-[drag-preview=true]/edge:!inline' : ''}`} d={path} />
                {renderInteractiveEdge ? (
                  <circle className={`generation-canvas-v2__edge-dot ${rasterReady ? 'hidden group-data-[dragging=true]/canvas:group-data-[drag-preview=true]/edge:!inline' : ''}`} cx={endX} cy={endY} r={3.2} />
                ) : null}
                {!readOnly && renderInteractiveEdge ? (
                  <path
                    className="generation-canvas-v2__edge-hit"
                    d={path}
                    role="button"
                    tabIndex={0}
                    aria-label={t('generationCommon.canvas.edge.select', {
                      source: source.title,
                      target: target.title,
                    })}
                    onPointerDown={(event) => {
                      event.stopPropagation()
                      onSetActiveEdge({
                        id: edge.id,
                        position: getCanvasPointFromClientPoint(event.clientX, event.clientY) ?? { x: midX, y: midY },
                      })
                    }}
                    onKeyDown={(event) => {
                      if (event.key !== 'Enter' && event.key !== ' ') return
                      event.preventDefault()
                      onSetActiveEdge({ id: edge.id })
                    }}
                  />
                ) : null}
              </>}
            </g>
          )
        })}
        {pending.map(({ id, path }) => (
          <path key={id} className="generation-canvas-v2__edge-preview" d={path}
            opacity={illustratedPending && rasterReady ? .4 : 1} />
        ))}
      </svg>
      {!readOnly && activeEdgeId ? (
        <div className="generation-canvas-v2__edge-controls absolute inset-0 z-[4] overflow-visible pointer-events-none">
          {edgeGeoms
            .filter(({ edge }) => edge.id === activeEdgeId)
            .map(({ edge, source, target, midX, midY }) => {
              if (visibleNodeIds && !visibleNodeIds.has(edge.source) && !visibleNodeIds.has(edge.target)) return null
              const position = activeEdge?.position || { x: midX, y: midY }
              return (
                <button
                  key={edge.id}
                  type="button"
                  className="generation-canvas-v2__edge-control absolute grid size-7 place-items-center rounded-full border border-oxlyc-line bg-oxlyc-paper text-workbench-danger shadow-oxlyc-sm pointer-events-auto hover:bg-workbench-danger-soft"
                  style={{
                    left: position.x,
                    top: position.y,
                    transform: `translate(-50%, -50%) scale(${tagScale})`,
                    transformOrigin: 'center',
                  }}
                  data-edge-id={edge.id}
                  aria-label={t('generationCommon.canvas.edge.disconnect', {
                    source: source.title,
                    target: target.title,
                  })}
                  title={t('generationCommon.canvas.edge.disconnectAction')}
                  onPointerDown={(event) => event.stopPropagation()}
                  onKeyDown={(event) => {
                    if (event.key === 'Escape') onSetActiveEdge(null)
                  }}
                  onClick={(event) => {
                    event.stopPropagation()
                    onDisconnectEdge(edge.id)
                    onSetActiveEdge(null)
                  }}
                >
                  <IconScissors size={14} stroke={1.8} aria-hidden="true" />
                </button>
              )
            })}
        </div>
      ) : null}
    </>
  )
}

export default React.memo(CanvasEdgeLayer)
