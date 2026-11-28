import { create } from 'zustand'
import type { CanvasQueuedMessage } from '../../../../electron/shared/canvasAssistantQueue'
import type { NativeCanvasSteer } from '../../../../electron/shared/nativeCanvas'
import { subscribeDesktopActiveProjectIdChange } from '../../../desktop/activeProject'
import { useProjectTaskHistoryState } from '../../project/projectTaskHistoryState'
import { useProjectCanvasStore } from '../../project/projectCanvasStore'

export type CanvasAssistantTurn = {
  projectId: string
  canvasId: string
  roleId: string
  threadId: string
  scope: string
  model?: string
  reasoningEffort?: string
  contextWindow?: number
  hermesModel?: CanvasQueuedMessage['hermesModel']
  cancel: (reason?: string) => void
  prepareFollowup: (row: CanvasQueuedMessage) => () => void
}

type TurnState = { turn: CanvasAssistantTurn | null; status: string; steer: NativeCanvasSteer | null }
const idle: TurnState = { turn: null, status: '', steer: null }
// The desktop window has one assistant connection. A scene switch changes its view, not its owner.
export const useCanvasAssistantTurn = create<TurnState>(() => idle)

export function startCanvasAssistantTurn(turn: CanvasAssistantTurn, status: string) {
  if (useCanvasAssistantTurn.getState().turn) return false
  const stopWatchingProject = subscribeDesktopActiveProjectIdChange(id => {
    if (id !== turn.projectId) turn.cancel()
  })
  const stopWatchingReset = useProjectTaskHistoryState.subscribe(state => {
    if (state.resettingProjectId === turn.projectId) turn.cancel()
  })
  const stopWatchingCanvas = useProjectCanvasStore.subscribe((state, previous) => {
    if (state.projectId !== turn.projectId || previous.projectId !== turn.projectId || state.canvases === previous.canvases) return
    if (!state.canvases.some(canvas => canvas.id === turn.canvasId) && previous.canvases.some(canvas => canvas.id === turn.canvasId)) {
      turn.cancel('发起这次请求的场次已删除，助手已停止后续操作。')
    }
  })
  useCanvasAssistantTurn.setState({ turn, status, steer: null })
  return () => {
    stopWatchingProject()
    stopWatchingReset()
    stopWatchingCanvas()
    if (useCanvasAssistantTurn.getState().turn === turn) useCanvasAssistantTurn.setState(idle)
  }
}

export function updateCanvasAssistantTurn(turn: CanvasAssistantTurn, change: Partial<Pick<TurnState, 'status' | 'steer'>>) {
  if (useCanvasAssistantTurn.getState().turn === turn) useCanvasAssistantTurn.setState(change)
}
