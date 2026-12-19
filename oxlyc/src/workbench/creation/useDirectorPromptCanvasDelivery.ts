import { uiText } from '../../../electron/i18n/uiText'
import React from 'react'
import type { CrewActivityEvent } from '../ai/crewActivityModel'
import { hasDeliveryReceipt, saveDeliveryReceipt } from './crewDeliveryReceipts'
import {
  deliverDirectorPromptToCanvas,
  isProgramFinalActivity,
  parseAcceptedProgramFinalPayload,
  parseFinalVideoPromptsPayload,
} from './directorPromptCanvasDelivery'
import { useWorkbenchStore } from '../workbenchStore'
import { extractWorkbenchDocumentText } from './creationAiModes'
import { parseScriptScenes } from './scriptOutline'
import { createDirectorPromptArchiveEntry, resolveDirectorPromptScene } from './directorPromptArchive'
import { useProjectCanvasStore } from '../project/projectCanvasStore'
import { persistActiveWorkbenchProjectNow } from '../project/workbenchProjectSession'
import { useDirectorPromptArchiveStore } from './directorPromptArchiveStore'
import { isCrewCanvasDeliveryReady } from './crewCanvasDeliveryReady'
import { useProjectTaskHistoryState } from '../project/projectTaskHistoryState'
import { useToastStore } from '../../ui/toast'
import { crewAssetSourceScope } from './crewAssetSourceLinks'

function receiptKey(projectId: string, eventId: string): string {
  return `oxlyc.director-prompt-canvas-delivered:${projectId}:${eventId}`
}

/**
 * Project-level delivery bridge. It deliberately does not depend on which
 * assistant panel or workspace tab is currently mounted.
 */
export function useDirectorPromptCanvasDelivery(projectId: string, activity: readonly CrewActivityEvent[]): void {
  const [retry, setRetry] = React.useState(0)

  React.useEffect(() => {
    if (!projectId || !activity.length) return
    let cancelled = false
    const epoch = useProjectTaskHistoryState.getState().epochs[projectId] ?? 0
    const current = () => !cancelled && epoch === (useProjectTaskHistoryState.getState().epochs[projectId] ?? 0)
    let timer: number | undefined
    const retryLater = () => {
      if (!current() || timer !== undefined) return
      timer = window.setTimeout(() => {
        timer = undefined
        if (current()) setRetry((value) => value + 1)
      }, 400)
    }
    const run = async () => {
      for (const event of activity) {
        if (!current()) return
        if (!isCrewCanvasDeliveryReady(projectId)) { retryLater(); return }
        if (event.projectId !== projectId) continue
        const programFinal = isProgramFinalActivity(event)
        if (event.kind !== 'reply' || (event.fromRoleId !== 'film-director' && !programFinal)) continue
        const payload = programFinal
          ? parseAcceptedProgramFinalPayload(event.content)
          : parseFinalVideoPromptsPayload(event.content)
        if (!payload) continue
        const taskId = event.id.split(':', 1)[0] || event.id
        const sourceScope = crewAssetSourceScope(event.taskBody, activity)
        const workbench = useWorkbenchStore.getState()
        const scenes = parseScriptScenes(extractWorkbenchDocumentText(workbench.workbenchDocument))
        const canvasState = useProjectCanvasStore.getState()
        const activeCanvasName = canvasState.canvases.find((canvas) => canvas.id === canvasState.activeCanvasId)?.name ?? ''
        const scene = resolveDirectorPromptScene(event, scenes, activeCanvasName)
        if (scene) {
          const archiveEntry = createDirectorPromptArchiveEntry({ event, taskId, scene, payload })
          useDirectorPromptArchiveStore.getState().archive(archiveEntry)
        }
        const receipt = receiptKey(projectId, event.id)
        // The document and video cards are one delivery. Revisions must not
        // recreate deleted cards or interrupt the user's current viewport.
        const delivered = hasDeliveryReceipt(receipt)
        deliverDirectorPromptToCanvas(payload, { deliveryKey: taskId, taskTitle: event.title,
          rootTaskId: sourceScope.rootTaskId, existingOnly: delivered, reveal: !delivered })
        const saved = await persistActiveWorkbenchProjectNow()
        if (!current()) return
        if (saved?.id !== projectId || !isCrewCanvasDeliveryReady(projectId)) { retryLater(); return }
        if (!delivered) {
          saveDeliveryReceipt(receipt)
          const warnings = [...new Set(payload.delivery_warnings ?? [])]
          if (warnings.length) useToastStore.getState().push({
            id: `${receipt}:warnings`, type: 'warning', ttl: false,
            message: uiText('promptsDeliveredLatestContentPreservedDifferencesForReview', { value1: warnings.length, value2: warnings.slice(0, 3).join('；'), value3: warnings.length > 3 ? '；其余差异保存在交付记录中。' : '' }),
          })
        }
      }
    }
    void run().catch(retryLater)
    return () => {
      cancelled = true
      if (timer !== undefined) window.clearTimeout(timer)
    }
  }, [activity, projectId, retry])
}
