import { uiText } from '../../../electron/i18n/uiText'
import React from 'react'
import { useCrewActivity } from '../ai/useCrewActivity'
import {
  persistActiveWorkbenchProjectNow,
} from '../project/workbenchProjectSession'
import { deliverProductionDesignToCanvas, diagnoseProductionDesignCanvasPayload } from './productionDesignCanvasDelivery'
import { isCrewCanvasDeliveryReady } from './crewCanvasDeliveryReady'
import { useProjectTaskHistoryState } from '../project/projectTaskHistoryState'
import { useToastStore } from '../../ui/toast'
import { crewAssetSourceScope } from './crewAssetSourceLinks'

const sessionReceipts = new Set<string>()
const reportedFailures = new Map<string, string>()

function receiptKey(projectId: string, eventId: string): string {
  return `oxlyc.production-design-canvas-delivered.v5:${projectId}:${eventId}`
}

function hasReceipt(key: string): boolean {
  if (sessionReceipts.has(key)) return true
  try { return window.localStorage.getItem(key) === '1' } catch { return false }
}

function saveReceipt(key: string): void {
  sessionReceipts.add(key)
  try { window.localStorage.setItem(key, '1') } catch { /* session receipt is enough */ }
}

function reportFailure(key: string, message: string, retry: () => void): void {
  if (reportedFailures.get(key) === message) return
  reportedFailures.set(key, message)
  useToastStore.getState().push({
    id: `${key}:error`, type: 'error', ttl: false,
    message, actionLabel: uiText('retryAddingToCanvas'),
    onAction: () => { reportedFailures.delete(key); retry() },
  })
}

function clearFailure(key: string): void {
  reportedFailures.delete(key)
  useToastStore.getState().remove(`${key}:error`)
}

/** Deliver only after project hydration and persistence binding are both ready. */
export function useProductionDesignCanvasDelivery(projectId: string): void {
  const activity = useCrewActivity(projectId, 'creation')
  const [retry, setRetry] = React.useState(0)

  React.useEffect(() => {
    if (!projectId || !activity.length) return undefined
    let cancelled = false
    const epoch = useProjectTaskHistoryState.getState().epochs[projectId] ?? 0
    const current = () => !cancelled && epoch === (useProjectTaskHistoryState.getState().epochs[projectId] ?? 0)
    let timer: number | undefined
    const retryLater = () => {
      if (timer !== undefined || !current()) return
      timer = window.setTimeout(() => {
        timer = undefined
        if (current()) setRetry((value) => value + 1)
      }, 400)
    }
    const run = async () => {
      if (!isCrewCanvasDeliveryReady(projectId)) {
        retryLater()
        return
      }
      for (const event of activity) {
        if (!current()) return
        if (!isCrewCanvasDeliveryReady(projectId)) { retryLater(); return }
        if (event.projectId !== projectId) continue
        if (event.kind !== 'reply' || !['production-designer', 'art-director'].includes(event.fromRoleId)) continue
        const receipt = receiptKey(projectId, event.id)
        if (hasReceipt(receipt)) continue
        const retryNow = () => { if (current()) setRetry((value) => value + 1) }
        const failure = (reason: string) => reportFailure(receipt, `美术“${event.title}”未落画布：${reason}`, retryNow)
        const diagnosis = diagnoseProductionDesignCanvasPayload(event.content)
        const payload = diagnosis.payload
        if (!payload) {
          if (diagnosis.matched) failure(diagnosis.issues.slice(0, 3).map(issue => `${issue.message}（${issue.path}）`).join('；'))
          continue
        }
        const expectedNodes = payload.asset_groups.reduce((sum, group) => sum + group.nodes.length, 0)
        if (expectedNodes === 0) continue
        try {
          const delivered = deliverProductionDesignToCanvas(payload, { sourceScope: crewAssetSourceScope(event.taskBody, activity) })
          if (delivered.createdNodes + delivered.updatedNodes + delivered.skippedNodes < expectedNodes) {
            failure('部分资产节点未能创建，已保留完成结果，可重试补回缺失节点')
            retryLater()
            continue
          }
          const saved = await persistActiveWorkbenchProjectNow()
          if (!current()) return
          if (saved?.id === projectId && isCrewCanvasDeliveryReady(projectId)) {
            saveReceipt(receipt)
            clearFailure(receipt)
          } else {
            failure('节点尚未保存到当前项目，可重试保存')
            retryLater()
          }
        } catch (cause) {
          if (!current()) return
          failure(cause instanceof Error ? cause.message : '画布投递失败，可重试')
          retryLater()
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
