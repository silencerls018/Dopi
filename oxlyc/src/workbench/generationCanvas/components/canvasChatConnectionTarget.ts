import { getDesktopActiveProjectId } from '../../../desktop/activeProject'
import { useProjectCanvasStore } from '../../project/projectCanvasStore'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { buildNativeCanvasChatAttachment } from '../model/canvasChatAttachment'
import { canvasAssistantPreferenceKey } from '../agent/canvasAssistantPreferences'
import { getActiveConversationId, getCanvasAssistantRole } from '../../ai/conversationPersistence'
import { CANVAS_ASSISTANT_ID, canvasNativeAssistantRoleId } from '../../../../electron/shared/canvasAssistant'
import { NATIVE_CANVAS_AGENTS } from '../../../../electron/shared/nativeCanvas'

export function currentCanvasChatScope(): { projectId: string; canvasId: string } | null {
  const projectId = getDesktopActiveProjectId() || '', canvasId = useProjectCanvasStore.getState().activeCanvasId || ''
  if (!projectId || !canvasId) return null
  if (getCanvasAssistantRole() !== CANVAS_ASSISTANT_ID && !NATIVE_CANVAS_AGENTS.some(agent => canvasNativeAssistantRoleId(canvasId, agent) === getCanvasAssistantRole())) return null
  return { projectId, canvasId }
}

export function queueCanvasNodeForChat(nodeId: string, target = currentCanvasChatScope()): boolean {
  const scope = currentCanvasChatScope()
  if (!scope || !target || target.projectId !== scope.projectId || target.canvasId !== scope.canvasId) return false
  const store = useGenerationCanvasStore.getState()
  const attachment = buildNativeCanvasChatAttachment(store.nodes.find(node => node.id === nodeId), scope)
  if (!attachment) return false
  const draftScope = JSON.stringify([canvasAssistantPreferenceKey(scope.projectId, scope.canvasId) + ':' + getCanvasAssistantRole(), getActiveConversationId('generation')])
  store.setGenerationAiQueuedAttachment({ ...attachment, draftScope })
  store.setGenerationAiCollapsed(false)
  return true
}

/** Pointer gestures are separate from HTML file drag/drop. Only the visible top surface may receive a line. */
export function dropCanvasConnectionOnChat(clientX: number, clientY: number, nodeId: string): boolean {
  const target = document.elementsFromPoint(clientX, clientY)[0]?.closest<HTMLElement>('[data-canvas-chat-drop="assistant"]')
  if (!target) return false
  queueCanvasNodeForChat(nodeId, { projectId: target.dataset.projectId || '', canvasId: target.dataset.canvasId || '' })
  // Even an invalid/stale chat target must not connect to a canvas node behind it.
  return true
}
