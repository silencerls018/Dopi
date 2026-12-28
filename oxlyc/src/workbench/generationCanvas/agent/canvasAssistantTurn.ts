import { chatText } from '../../../../electron/shared/canvasChatCopy'
import { create } from 'zustand'
import type { CanvasQueuedMessage } from '../../../../electron/shared/canvasAssistantQueue'
import type { NativeCanvasSteer } from '../../../../electron/shared/nativeCanvas'
import type { CanvasTurnSelection } from './canvasSteerSelection'
import { useProjectTaskHistoryState } from '../../project/projectTaskHistoryState'
import { useProjectCanvasStore } from '../../project/projectCanvasStore'

export type CanvasAssistantTurn = {
  projectId: string
  canvasId: string
  operationCanvasId?: string
  roleId: string
  threadId: string
  scope: string
  turnSelection?: CanvasTurnSelection
  assetFeedback?: import('../../../../electron/shared/canvasAssetFeedback').AssetFeedbackMode
  assetCard?: { id: string; directory: readonly Pick<import('../../dramaAssets/model').DramaAsset,
    'id' | 'name' | 'canonicalName' | 'sourceName' | 'referenceAliases' | 'archived'>[] }
  assetFeedbackNodeId?: string
  stopForScopeChange?: () => Promise<void>
  model?: string
  reasoningEffort?: string
  contextWindow?: number
  hermesModel?: CanvasQueuedMessage['hermesModel']
  flushReply?: () => void
  cancel: (reason?: string) => void
  prepareFollowup: (row: CanvasQueuedMessage, interrupted?: boolean) => () => void
}

type ConnectionDetails = { status: string; steer: NativeCanvasSteer | null; steerMode?: 'interrupt' }
type CanvasAssistantConnection = ConnectionDetails & { turn: CanvasAssistantTurn }
type TurnState = { connections: ReadonlyMap<string, CanvasAssistantConnection> }
const idle = { turn: null, status: '', steer: null, steerMode: undefined } as const
export const useCanvasAssistantTurn = create<TurnState>(() => ({ connections: new Map() }))

// Hermes shares a thread across scenes. Two canvases viewing that thread share its turn.
const conversationKey = (projectId: string, roleId: string, threadId: string) => JSON.stringify([projectId, roleId, threadId])

export function getCanvasAssistantConnection(projectId: string, roleId: string, threadId: string, state = useCanvasAssistantTurn.getState()) {
  return state.connections.get(conversationKey(projectId, roleId, threadId)) ?? idle
}

export function startCanvasAssistantTurn(turn: CanvasAssistantTurn, status: string) {
  const key = conversationKey(turn.projectId, turn.roleId, turn.threadId)
  if (useCanvasAssistantTurn.getState().connections.has(key)) return false
  const stopWatchingReset = useProjectTaskHistoryState.subscribe(state => {
    if (state.resettingProjectId === turn.projectId) turn.cancel()
  })
  const stopWatchingCanvas = useProjectCanvasStore.subscribe((state, previous) => {
    if (state.projectId !== turn.projectId || previous.projectId !== turn.projectId || state.canvases === previous.canvases) return
    if (turn.operationCanvasId && !state.canvases.some(canvas => canvas.id === turn.operationCanvasId)) {
      turn.cancel(chatText('目标画布已被移除，Dopi 已停止后续操作。请重新选择画布。', 'Target canvas removed. Dopi stopped further actions. Choose another canvas.'))
    } else if (!state.canvases.some(canvas => canvas.id === turn.canvasId) && previous.canvases.some(canvas => canvas.id === turn.canvasId)) {
      turn.cancel(chatText('发起这次请求的场次已删除，助手已停止后续操作。', 'The original scene was deleted. The assistant stopped further actions.'))
    }
  })
  useCanvasAssistantTurn.setState(state => ({ connections: new Map(state.connections).set(key, { turn, status, steer: null }) }))
  return () => {
    stopWatchingReset()
    stopWatchingCanvas()
    useCanvasAssistantTurn.setState(state => {
      if (state.connections.get(key)?.turn !== turn) return state
      const connections = new Map(state.connections)
      connections.delete(key)
      return { connections }
    })
  }
}

export function cancelRemovedProjectCanvasTurns(projectId: string) {
  for (const { turn } of useCanvasAssistantTurn.getState().connections.values()) {
    if (turn.projectId === projectId) turn.cancel(chatText('发起这次请求的项目已移除。', 'The original project was removed.'))
  }
}

export function updateCanvasAssistantTurn(turn: CanvasAssistantTurn, change: Partial<ConnectionDetails>) {
  const key = conversationKey(turn.projectId, turn.roleId, turn.threadId)
  useCanvasAssistantTurn.setState(state => {
    const current = state.connections.get(key)
    if (current?.turn !== turn) return state
    return { connections: new Map(state.connections).set(key, { ...current, ...change }) }
  })
}
