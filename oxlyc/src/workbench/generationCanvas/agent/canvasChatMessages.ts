import { sanitizeCanvasChatActivities, sanitizeCanvasChatReferences, type CanvasChatActivity } from '../../../../electron/shared/canvasChat'
import type { WorkbenchAiMessage } from '../../ai/workbenchAiTypes'

/** Receipts update their original turn in place. Only completed operations yield result cards. */
export function applyCanvasChatActivity(message: WorkbenchAiMessage, incoming: CanvasChatActivity,
  scope: { projectId: string; canvasId: string }): WorkbenchAiMessage {
  const activity = sanitizeCanvasChatActivities([incoming])[0]
  if (!activity) return message
  const references = (activity.references || []).filter(ref => ref.projectId === scope.projectId && ref.canvasId === scope.canvasId)
  const safeActivity = { ...activity, ...(activity.references ? { references } : {}) }
  const rows = message.canvasActivity || []
  const existing = rows.find(row => row.id === activity.id)
  // A late start cannot reopen a completed operation.
  if (existing && existing.status !== 'running' && activity.status === 'running') return message
  const canvasActivity = existing ? rows.map(row => row.id === activity.id ? safeActivity : row) : [...rows, safeActivity]
  const canvasReferences = sanitizeCanvasChatReferences([
    ...(message.canvasReferences || []), ...(activity.status === 'done' && activity.kind !== 'notice' ? references : []),
  ])
  return { ...message, canvasActivity, ...(canvasReferences.length ? { canvasReferences } : {}) }
}

/** A turn ending is not proof that every pending tool completed. Retain receipts without inventing success. */
export function settleCanvasChatActivities(message: WorkbenchAiMessage, outcome: 'done' | 'error' | 'cancelled'): WorkbenchAiMessage {
  if (!message.canvasActivity?.some(activity => activity.status === 'running')) return message
  return { ...message, canvasActivity: message.canvasActivity.map(activity => activity.status !== 'running' ? activity : {
    ...activity, status: outcome === 'error' ? 'error' : 'cancelled', finishedAt: Date.now(),
    message: outcome === 'done' ? '未收到完成回执，请查看画布确认' : outcome === 'error' ? '本轮执行未完成，请查看画布确认' : '已停止，已完成的结果仍保留',
  }) }
}
