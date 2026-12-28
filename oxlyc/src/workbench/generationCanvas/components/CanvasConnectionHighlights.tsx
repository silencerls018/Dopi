import React from 'react'
import type { GenerationCanvasEdge, GenerationCanvasNode } from '../model/generationCanvasTypes'
import { resolveNodeVisualSize } from '../nodes/nodeSizing'
import { ConnectionThemeFrame } from './ConnectionThemeFrame'
import { isDecoratedStyle } from './connectionThemes'
import { useFlowPaused } from './useFlowPaused'
import {
  connectionHighlightColorValue,
  connectionHighlightDurationSeconds,
  connectionHighlightEnabled,
  useConnectionHighlightColor,
  useConnectionHighlightSpeed,
  useConnectionRevealDelay,
  useConnectionStyle,
  useFlowStyle,
} from './connectionHighlightPreference'

// Unlike focus, a decorative frame always belongs to a visible wire.
function connectedFrameIds(
  edges: readonly Pick<GenerationCanvasEdge, 'source' | 'target'>[],
  selected: ReadonlySet<string>,
  wireNodeId?: string,
) {
  const ids = new Set<string>()
  if (wireNodeId) ids.add(wireNodeId)
  if (selected.size) {
    for (const { source, target } of edges) {
      if (!selected.has(source) && !selected.has(target)) continue
      ids.add(source)
      ids.add(target)
    }
  }
  return ids
}

export const CanvasConnectionHighlights = React.memo(function CanvasConnectionHighlights({
  nodes,
  edges,
  selectedNodeIds,
  wireNodeId,
  highlightedNodeIds,
  zoom,
  linkFocus = false,
}: {
  nodes: GenerationCanvasNode[]
  edges: readonly GenerationCanvasEdge[]
  selectedNodeIds: ReadonlySet<string>
  wireNodeId?: string
  highlightedNodeIds: Set<string>
  zoom: number
  linkFocus?: boolean
}): React.JSX.Element | null {
  const color = useConnectionHighlightColor()
  const speed = useConnectionHighlightSpeed()
  const art = useConnectionStyle()
  const delay = useConnectionRevealDelay()
  const flow = useFlowStyle()
  const paused = useFlowPaused()
  const decorated = isDecoratedStyle(art)
  const frameIds = React.useMemo(() => decorated
    ? connectedFrameIds(edges, selectedNodeIds, wireNodeId)
    : highlightedNodeIds, [decorated, edges, selectedNodeIds, wireNodeId, highlightedNodeIds])
  const animated = connectionHighlightEnabled(color)
  if (!frameIds.size || (!decorated && !animated && !linkFocus)) return null
  const compact = zoom < .45 || frameIds.size > 16
  const inverseZoom = 1 / Math.max(zoom, 0.01)
  // 画布容器本身会缩放，因此用反向缩放把间距、线宽稳定在屏幕像素上。
  const screenGap = 4.5
  const gap = screenGap * inverseZoom
  return (
    <div
      className="generation-canvas-v2__connection-highlights"
      data-static={(!decorated && !animated) || undefined}
      style={{
        '--frame-unit': `${inverseZoom}px`,
        '--frame-delay': `${delay}ms`,
        '--generation-connection-highlight': connectionHighlightColorValue(color, linkFocus),
        '--generation-connection-highlight-width': `${2.5 * inverseZoom}px`,
        '--generation-connection-highlight-gap': `${gap}px`,
        '--generation-connection-highlight-duration': `${connectionHighlightDurationSeconds(speed)}s`,
      } as React.CSSProperties}
      aria-hidden="true"
    >
      {nodes.filter((node) => frameIds.has(node.id)).map((node) => {
        const size = resolveNodeVisualSize(node)
        const style = { transform: `translate(${node.position.x - gap}px, ${node.position.y - gap}px)`, width: size.width + gap * 2, height: size.height + gap * 2 }
        return decorated
          ? <ConnectionThemeFrame key={node.id} art={art} style={style} compact={compact} still={paused || flow === 'off'} />
          : <div key={node.id} className="generation-canvas-v2__connection-highlight" style={style} />
      })}
    </div>
  )
})
