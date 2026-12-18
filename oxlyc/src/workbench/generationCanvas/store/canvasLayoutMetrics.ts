import { pendingCanvasLayoutNodeIds } from '../../../../electron/shared/canvasLayoutProtection'
import { useProjectCanvasStore } from '../../project/projectCanvasStore'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { getNodeSize, isGenerationNodeKind } from '../model/generationNodeKinds'
import { readCThinkRun } from '../nodes/cthink/cthinkRun'
import { resolveNodeFootprintSize } from '../nodes/nodeSizing'
import { MAX_NODE_HEIGHT, MAX_NODE_WIDTH, mediaResultRatio, usesDefaultMediaSize } from '../nodes/mediaPreviewSize'
import { inlineComposerFootprintHeight } from '../nodes/inlineComposerLayout'
import { useGenerationQueueStore } from '../runner/generationQueueStore'

type Size = { width: number; height: number }
type MetricNode = Pick<GenerationCanvasNode, 'id' | 'kind' | 'size' | 'meta' | 'prompt' | 'result' | 'renderKind' | 'categoryId'>

function valid(size?: Size): size is Size {
  return !!size && Number.isFinite(size.width) && size.width > 0 && Number.isFinite(size.height) && size.height > 0
}

/** Use the same geometry as group frames, including pinned editors, before adding any gap. */
export function canvasLayoutSize(node: Omit<MetricNode, 'id'> & { id?: string }): Size {
  const entry = !node.size || valid(node.size) ? node : { ...node, size: undefined }
  // A result may not report its dimensions until it decodes. Reserve the
  // preview bounds while waiting, without writing estimates to the document.
  if ((entry.result?.url || entry.kind === 'asset') && (entry.result?.type === 'image' || entry.result?.type === 'video')
      && usesDefaultMediaSize(entry) && !mediaResultRatio(entry)) {
    return { width: MAX_NODE_WIDTH, height: MAX_NODE_HEIGHT + inlineComposerFootprintHeight(entry) }
  }
  if (isGenerationNodeKind(entry.kind)) {
    const rendered = resolveNodeFootprintSize(entry)
    if (valid(rendered)) return rendered
  }
  return getNodeSize(entry)
}

/** Renderer-only input to a layout pass. Never store these transient fields in a project. */
export function canvasLayoutMetrics(nodes: readonly MetricNode[], canvasId?: string): {
  sizes: Record<string, Size>
  busyNodeIds: string[]
} {
  const project = useProjectCanvasStore.getState()
  const scope = { projectId: project.projectId, canvasId: canvasId ?? project.activeCanvasId }
  const pending = pendingCanvasLayoutNodeIds(useGenerationQueueStore.getState(), scope)
  const sizes: Record<string, Size> = Object.create(null)
  const busyNodeIds: string[] = []
  for (const node of nodes) {
    sizes[node.id] = canvasLayoutSize(node)
    if (pending.has(node.id) || readCThinkRun(node, scope.projectId)) busyNodeIds.push(node.id)
  }
  return { sizes, busyNodeIds }
}
