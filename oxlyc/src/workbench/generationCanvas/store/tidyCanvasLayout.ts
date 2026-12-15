import { planCanvasLayout } from '../../../../electron/shared/canvasWorkflowLayout'
import type { GenerationCanvasEdge, GenerationCanvasNode, NodeGroup } from '../model/generationCanvasTypes'
import { canvasLayoutMetrics } from './canvasLayoutMetrics'

export type TidyLayoutMode = 'type' | 'flow'
export type TidyLayoutSummary = ReturnType<typeof planCanvasLayout>['summary']
export type TidyNode = Omit<GenerationCanvasNode, 'title'> & { title?: string }
export type TidyEdge = Pick<GenerationCanvasEdge, 'source' | 'target' | 'mode'>

/** The renderer supplies transient geometry and queue ownership. All ordering and verification live in the shared planner. */
export function planTidyCategory(
  { nodes, edges, groups }: { nodes: readonly TidyNode[]; edges: readonly TidyEdge[]; groups: readonly NodeGroup[] },
  options: { categoryId?: string; targetAspect: number; mode: TidyLayoutMode },
) {
  return planCanvasLayout({ nodes, edges, groups, capabilityLayout: canvasLayoutMetrics(nodes) }, options)
}

export function tidyCanvasLayout(
  nodes: readonly TidyNode[], edges: readonly TidyEdge[], targetAspect: number, mode: TidyLayoutMode = 'flow',
) {
  return planTidyCategory({ nodes, edges, groups: [] }, { mode, targetAspect }).positions
}
