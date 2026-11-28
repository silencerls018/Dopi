import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { getNodeSize } from './generationCanvasGeometry'

export type MinimapRect = { id: string; x: number; y: number; width: number; height: number }

/** Progress, prompts and media updates do not change the navigation bitmap. */
export function createMinimapGeometrySelector() {
  let previous: MinimapRect[] = []
  return (nodes: GenerationCanvasNode[]): MinimapRect[] => {
    const next = nodes.map(node => ({ id: node.id, x: node.position.x, y: node.position.y, ...getNodeSize(node) }))
    if (next.length === previous.length && next.every((rect, index) => {
      const old = previous[index]
      return rect.id === old.id && rect.x === old.x && rect.y === old.y && rect.width === old.width && rect.height === old.height
    })) return previous
    return previous = next
  }
}
