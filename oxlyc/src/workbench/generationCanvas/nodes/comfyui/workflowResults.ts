import type { WorkflowScope, WorkflowSnapshot } from '../../../../../electron/comfyui/workflowContract'
import { isRetiredCanvasKind } from '../../../../../electron/shared/canvasControl'
import { useProjectCanvasStore } from '../../../project/projectCanvasStore'
import { useGenerationCanvasStore } from '../../store/generationCanvasStore'
import { canvasDraftAnchor, layoutCanvasDrafts } from '../../store/layoutCanvasDrafts'
import type { CreateNodeInput } from '../../store/canvasStoreTypes'
import type { GenerationNodeResult } from '../../model/generationCanvasTypes'

export function applyWorkflowResults(scope: WorkflowScope, snapshot: WorkflowSnapshot): boolean {
  const identity = useProjectCanvasStore.getState()
  if (identity.projectId !== scope.projectId || identity.activeCanvasId !== scope.canvasId) return false
  const state = useGenerationCanvasStore.getState()
  const parent = state.nodes.find(node => node.id === scope.nodeId && node.kind === 'comfyui')
  if (!parent) return false
  const delivered = new Set(Array.isArray(parent.meta?.comfyuiDeliveredIds) ? parent.meta.comfyuiDeliveredIds as string[] : [])
  let existingKeys: Set<unknown> | undefined
  const drafts: Array<CreateNodeInput & { result: GenerationNodeResult }> = []
  for (const run of [...snapshot.runs].reverse()) {
    for (const output of run.outputs) {
      if (isRetiredCanvasKind(output.kind)) continue
      if (!output.url && output.text === undefined) continue
      const key = run.id + ':' + output.id
      if (delivered.has(key)) continue
      // Polling an unchanged workflow must not rescan the whole canvas.
      existingKeys ??= new Set(state.nodes.map(node => node.meta?.comfyuiOutputKey))
      if (!existingKeys.has(key)) {
        drafts.push({
          kind: output.kind === 'text' ? 'text' : 'asset',
          title: output.filename || `ComfyUI ${delivered.size + 1}`, categoryId: parent.categoryId,
          size: { width: 300, height: 240 },
          meta: { comfyuiParentId: parent.id, comfyuiOutputKey: key },
          ...(output.text !== undefined ? { prompt: output.text } : {}),
          result: { id: 'comfyui-' + key, type: output.kind, url: output.url,
            assetId: output.assetId, text: output.text, taskId: run.promptId, taskKind: 'workflow',
            createdAt: run.updatedAt, model: 'ComfyUI', provenance: { provider: 'comfyui-workflow', vendorRequestId: run.promptId, timestamp: run.createdAt } },
        })
      }
      delivered.add(key)
    }
  }
  if (drafts.length) {
    const positions = layoutCanvasDrafts(drafts, state.nodes, { anchor: canvasDraftAnchor(parent), groups: state.groups })
    drafts.forEach(({ result, ...input }, index) => {
      const created = state.addNode({ ...input, position: positions[index], exactPosition: true, select: false })
      state.addNodeResult(created.id, result)
    })
  }
  if (drafts.length || delivered.size !== ((parent.meta?.comfyuiDeliveredIds as string[] | undefined)?.length || 0))
    state.updateNode(parent.id, { meta: { ...parent.meta, comfyuiDeliveredIds: [...delivered] } })
  return drafts.length > 0
}
