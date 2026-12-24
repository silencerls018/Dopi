import type { CanvasChatActivity, CanvasChatReference } from '../../../../electron/shared/canvasChat'
import { useProjectCanvasStore } from '../../project/projectCanvasStore'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import type { CanvasChatScope } from './canvasChatReferences'

/** A receipt can arrive after a canvas switch, batch split or a second render.
 * Result ids are a set, never a positional zip with the displayed nodes. */
export function captureCanvasResults(activity: CanvasChatActivity, scope: CanvasChatScope): CanvasChatActivity {
  if (activity.kind || activity.status !== 'done' || !activity.references?.length ||
      !['oxlyc_generate', 'oxlyc_generation_task'].includes(activity.toolName)) return activity
  const project = useProjectCanvasStore.getState()
  const snapshot = project.projectId !== scope.projectId ? undefined : project.activeCanvasId === scope.canvasId
    ? useGenerationCanvasStore.getState() : project.canvases.find(c => c.id === scope.canvasId)?.snapshot
  const nodes = new Map(snapshot?.nodes.map(node => [node.id, node]))
  const ids = activity.resultIds && new Set(activity.resultIds)
  const references = activity.references.map((ref): CanvasChatReference => {
    if (ref.kind !== 'node') return ref
    const node = nodes.get(ref.id), result = node?.result
    if (ref.projectId !== scope.projectId || ref.canvasId !== scope.canvasId ||
        activity.targetCanvasId && activity.targetCanvasId !== scope.canvasId ||
        !result?.id || !result.url || ids && !ids.has(result.id)) return { ...ref, delivery: { type: 'unavailable' } }
    const cardId = typeof node?.meta?.assetId === 'string' && node.meta.assetId
    return { ...ref, delivery: { type: result.type === 'image' ? 'image' : 'other', resultId: result.id, ...(cardId && { cardId }) } }
  })
  return { ...activity, references }
}
