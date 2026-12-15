import type { WorkbenchAiMessage } from '../../ai/workbenchAiTypes'
import { canvasWriterConflictMessage } from './canvasWriterConflictMessage'

export function latestCanvasWriterFailure(history: readonly WorkbenchAiMessage[], userId: string) {
  const user = history.at(-2), reply = history.at(-1)
  if (user?.id !== userId || user.role !== 'user' || reply?.role !== 'assistant' || reply.status !== 'error') return
  if (reply.canvasReferences?.length || reply.canvasActivity?.some(activity => activity.toolName !== 'canvas.promptSource')) return
  return canvasWriterConflictMessage(reply.content) ? reply : undefined
}
