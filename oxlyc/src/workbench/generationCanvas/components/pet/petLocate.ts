import { getDesktopActiveProjectId } from '../../../../desktop/activeProject'
import { useProjectCanvasStore } from '../../../project/projectCanvasStore'
import { FOCUS_CANVAS_CHAT_REFERENCE_EVENT } from '../../agent/canvasChatReferences'
import { useCanvasOpeningStore } from '../../loading/canvasOpeningStore'
import { useGenerationCanvasStore } from '../../store/generationCanvasStore'
import type { PetNodeReference } from './petNodeReference'

// A chip or menu can outlive a canvas switch. Never resolve a reused ID
// against a new board, or turn a stale click into a chat request.
export function focusPetNode({ projectId, canvasId, nodeId }: Pick<PetNodeReference, 'projectId' | 'canvasId' | 'nodeId'>) {
  const project = useProjectCanvasStore.getState()
  const canvas = useGenerationCanvasStore.getState()
  if (!projectId || projectId !== getDesktopActiveProjectId() || projectId !== project.projectId ||
      !canvasId || canvasId !== project.activeCanvasId || useCanvasOpeningStore.getState().reading ||
      !canvas.isReady || !nodeId || !canvas.nodes.some(node => node.id === nodeId)) return false
  window.dispatchEvent(new CustomEvent(FOCUS_CANVAS_CHAT_REFERENCE_EVENT, {
    detail: { kind: 'node', id: nodeId, projectId, canvasId },
  }))
  return true
}
