import React from 'react'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { resolveNodeVisualSize } from '../nodes/nodeSizing'
import {
  connectionHighlightColorValue,
  connectionHighlightDurationSeconds,
  connectionHighlightEnabled,
  useConnectionHighlightColor,
  useConnectionHighlightSpeed,
} from './connectionHighlightPreference'

export const CanvasConnectionHighlights = React.memo(function CanvasConnectionHighlights({
  nodes,
  highlightedNodeIds,
  zoom,
  linkFocus = false,
}: {
  nodes: GenerationCanvasNode[]
  highlightedNodeIds: Set<string>
  zoom: number
  linkFocus?: boolean
}): JSX.Element | null {
  const color = useConnectionHighlightColor()
  const speed = useConnectionHighlightSpeed()
  const animated = connectionHighlightEnabled(color)
  if (!highlightedNodeIds.size || (!animated && !linkFocus)) return null
  const inverseZoom = 1 / Math.max(zoom, 0.01)
  // 画布容器本身会缩放，因此用反向缩放把间距、线宽稳定在屏幕像素上。
  const screenGap = 4.5
  const gap = screenGap * inverseZoom
  return (
    <div
      className="generation-canvas-v2__connection-highlights"
      data-static={!animated || undefined}
      style={{
        '--generation-connection-highlight': connectionHighlightColorValue(color, linkFocus),
        '--generation-connection-highlight-width': `${2.5 * inverseZoom}px`,
        '--generation-connection-highlight-gap': `${gap}px`,
        '--generation-connection-highlight-duration': `${connectionHighlightDurationSeconds(speed)}s`,
      } as React.CSSProperties}
      aria-hidden="true"
    >
      {nodes.filter((node) => highlightedNodeIds.has(node.id)).map((node) => {
        const size = resolveNodeVisualSize(node)
        return <div key={node.id} className="generation-canvas-v2__connection-highlight" style={{ transform: `translate(${node.position.x - gap}px, ${node.position.y - gap}px)`, width: size.width + gap * 2, height: size.height + gap * 2 }} />
      })}
    </div>
  )
})
