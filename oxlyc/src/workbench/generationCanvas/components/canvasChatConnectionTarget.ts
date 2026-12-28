import { getDesktopActiveProjectId } from '../../../desktop/activeProject'
import { useProjectCanvasStore } from '../../project/projectCanvasStore'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { buildNativeCanvasChatAttachment } from '../model/canvasChatAttachment'
import { canvasAssistantPreferenceKey, selectedCanvasAssistantRole } from '../agent/canvasAssistantPreferences'
import { getCanvasAssistantRole, isProjectConversationReady, setCanvasConversationWire } from '../../ai/conversationPersistence'
import { getActiveThreadId } from '../../ai/conversationThreads'
import type { ConnectionAnchorSide } from '../store/canvasStoreTypes'
import { CANVAS_ASSISTANT_ID, canvasNativeAssistantRoleId } from '../../../../electron/shared/canvasAssistant'
import { NATIVE_CANVAS_AGENTS } from '../../../../electron/shared/nativeCanvas'
import { readCanvasPetEnabled } from './pet/petPreference'

type ChatScope = { projectId: string; canvasId: string }

function recipient(target?: ChatScope) {
  const projectId = getDesktopActiveProjectId(), canvasId = useProjectCanvasStore.getState().activeCanvasId
  if (!projectId || !canvasId || !isProjectConversationReady(projectId) ||
      target && (target.projectId !== projectId || target.canvasId !== canvasId)) return
  const store = useGenerationCanvasStore.getState()
  const roleId = store.generationAiCollapsed ? selectedCanvasAssistantRole(projectId, canvasId) : getCanvasAssistantRole()
  if (roleId !== CANVAS_ASSISTANT_ID && roleId !== canvasNativeAssistantRoleId(canvasId, 'dopi') &&
      !NATIVE_CANVAS_AGENTS.some(agent => canvasNativeAssistantRoleId(canvasId, agent) === roleId)) return
  return { projectId, canvasId, roleId, store, threadId: getActiveThreadId(projectId, 'generation', Date.now(), roleId) }
}

/** An explicit file handoff from the document menu still supplies the original document. */
export function queueCanvasNodeForChat(nodeId: string): boolean {
  const chat = recipient()
  if (!chat) return false
  const { projectId, canvasId, roleId, threadId, store } = chat
  const attachment = buildNativeCanvasChatAttachment(store.nodes.find(node => node.id === nodeId), { projectId, canvasId })
  if (!attachment) return false
  const draftScope = JSON.stringify([canvasAssistantPreferenceKey(projectId, canvasId) + ':' + roleId, threadId])
  store.setGenerationAiQueuedAttachment({ ...attachment, draftScope })
  store.setGenerationAiCollapsed(false)
  return true
}

/** A port identifies a live node, even if it happens to have a finished media file. */
export function connectCanvasNodeToChat(nodeId: string, wireSide: ConnectionAnchorSide, target?: ChatScope & { floating?: boolean }): boolean {
  const chat = recipient(target)
  if (!chat) return false
  const { projectId, canvasId, roleId, threadId, store } = chat
  if (!store.nodes.some(node => node.id === nodeId)) return false
  // A menu follows the selected presentation. A direct drop belongs to the
  // actual composer under the pointer, including an expanded pet conversation.
  const petMenu = !target && readCanvasPetEnabled()
  const referenceId = crypto.randomUUID()
  const wire = { nodeId, wireSide, referenceId, ...(petMenu && { petMenu: true as const }) }
  if (!setCanvasConversationWire(projectId, roleId, threadId, canvasId, wire)) return false
  if (petMenu) {
    useGenerationCanvasStore.setState({ generationAiCollapsed: true,
      generationAiPetRequest: { projectId, canvasId, roleId, threadId, referenceId } })
  } else if (!target?.floating) store.setGenerationAiCollapsed(false)
  return true
}

/** Pointer gestures are separate from HTML file drag/drop. Only the visible top surface may receive a line. */
export function dropCanvasConnectionOnChat(clientX: number, clientY: number, nodeId: string, wireSide: ConnectionAnchorSide): boolean {
  const target = document.elementsFromPoint(clientX, clientY)[0]?.closest<HTMLElement>('[data-canvas-chat-drop="assistant"]')
  if (!target) return false
  connectCanvasNodeToChat(nodeId, wireSide, { projectId: target.dataset.projectId || '', canvasId: target.dataset.canvasId || '',
    floating: !!target.closest?.('[data-pet-chat]') })
  // Even an invalid/stale chat target must not connect to a canvas node behind it.
  return true
}
