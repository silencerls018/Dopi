import { planCanvasLayout } from '../shared/canvasWorkflowLayout'
import { canvasLayoutReport } from '../shared/organizeCanvasTool'
import type { CanvasSnapshot } from './canvasGraph'

/** Apply to the edit transaction's clone. Older recorded category operations have no mode. */
export function organizeByCategory(snapshot: CanvasSnapshot, mode: unknown = 'type') {
  if (mode !== 'flow' && mode !== 'type') throw new Error('不支持该画布整理方式。')
  const { positions, summary } = planCanvasLayout(snapshot, { mode })
  for (const node of snapshot.nodes) {
    const point = positions.get(node.id)
    // Do not replace an unchanged position object, including any legacy metadata on locked nodes.
    if (point && (point.x !== node.position.x || point.y !== node.position.y)) {
      node.position = { ...node.position, x: point.x, y: point.y }
    }
  }
  return { ...summary, mode, message: canvasLayoutReport(summary) }
}
