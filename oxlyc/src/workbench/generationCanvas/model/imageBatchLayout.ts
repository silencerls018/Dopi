import type { GenerationCanvasNode } from './generationCanvasTypes'
import { listNodeMediaResults } from './nodeResultLifecycle'

export function usesAutomaticImageBatchLayout(node: Pick<GenerationCanvasNode, 'categoryId'>): boolean {
  return node.categoryId === 'scene' || node.categoryId === 'cast' || node.categoryId === 'prop'
}

/** Recover only the current generation batch; earlier attempts stay in history. */
export function currentImageBatchIds(node: GenerationCanvasNode): string[] {
  if (!usesAutomaticImageBatchLayout(node) || node.result?.type !== 'image' || !node.result.createdAt) return []
  return listNodeMediaResults(node)
    .filter((entry) => entry.type === 'image' && entry.createdAt === node.result!.createdAt)
    .map((entry) => entry.id)
}
