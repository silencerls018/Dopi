import { EventEmitter } from 'node:events'

export const analysisEvents = new EventEmitter()

/** Called only after the library write succeeds, including for assistant-initiated imports. */
export function notifyAnalysisCardsPublished(projectId: string): void {
  try {
    analysisEvents.emit('published', projectId)
  } catch (error) {
    // The commit has already succeeded. Never report a delivery failure as a failed write.
    console.warn('[Dopi] 资产卡已入库，无法通知资产库刷新', error)
  }
}
