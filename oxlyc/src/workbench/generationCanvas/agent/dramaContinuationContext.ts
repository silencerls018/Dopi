import { DRAMA_ANALYSIS_TOOL, isDramaTaskId } from '../../../../electron/shared/dramaAnalysisTool'
import { dramaContinuationReceiptPrefix, isDramaContinuationReply } from '../../../../electron/shared/dramaContinuation'
import type { WorkbenchAiMessage } from '../../ai/workbenchAiTypes'

/** Supply host receipts even if the provider has lost part of the chat. A new topic ends the chain. */
export function dramaContinuationContext(text: string, history: readonly WorkbenchAiMessage[]): string {
  if (!isDramaContinuationReply(text)) return ''
  for (let i = history.length - 1; i >= 0; i--) {
    const message = history[i]
    if (message.role === 'user') {
      if (!isDramaContinuationReply(message.content)) break
      continue
    }
    const activities = message.canvasActivity ?? []
    if (activities.some(item => item.question)) break
    const receipts = activities.filter(item => item.toolName === DRAMA_ANALYSIS_TOOL && item.status === 'done' && isDramaTaskId(item.dramaTaskId))
    if (receipts.length) {
      const tasks = new Map(receipts.map(item => [item.dramaTaskId!, item.message]))
      const pending = [...tasks].filter(([, progress]) => {
        const counts = /已交稿 (\d+) \/ (\d+) 段/u.exec(progress ?? '')
        return !counts || Number(counts[1]) < Number(counts[2])
      }).map(([taskId]) => taskId)
      return pending.length ? dramaContinuationReceiptPrefix + JSON.stringify(pending) : ''
    }
  }
  return ''
}
