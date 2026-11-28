import React from 'react'
import { useTranslation } from 'react-i18next'

import { alertDialog } from '../../design'
import { useWorkbenchStore } from '../workbenchStore'
import { productionRunApi } from './productionRunApi'
import { useProductionRunStore } from './productionRunStore'
import { buildProductionRunView, type ProductionRunPrimaryAction } from './productionRunView'
import { useActiveProductionRun } from './useActiveProductionRun'
import { openProductionSceneReview, revealProductionNode } from './sceneVideoReview'

export function useProductionStatus(projectId?: string | null) {
  const { t } = useTranslation()
  const production = useActiveProductionRun(projectId)
  const view = React.useMemo(
    () => production.run ? buildProductionRunView(production.run) : null,
    [production.run],
  )

  const onPrimaryAction = React.useCallback(async (action: Exclude<ProductionRunPrimaryAction, null>) => {
    const run = production.run
    if (!run) return
    const targetJob = run.jobs.find((job) => job.jobId === view?.targetId)
      ?? [...run.jobs].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0]

    if (action === 'open-stage') {
      if (targetJob?.nodeId && !revealProductionNode(run.projectId, targetJob.nodeId)) {
        await alertDialog({ title: '制作任务', message: '无法确定此任务的原始场次。请从场次列表打开对应画布。' })
        return
      }
      useWorkbenchStore.getState().setWorkspaceMode('generation')
      useWorkbenchStore.getState().requestCanvasFit()
      return
    }
    if (action === 'review-rough-cut' || action === 'open-export') {
      try { openProductionSceneReview(run, action === 'open-export' ? 'export' : 'review') }
      catch (error) { await alertDialog({ title: '场次审片', message: error instanceof Error ? error.message : String(error) }) }
      return
    }
    if (action === 'reconcile') {
      if (targetJob?.nodeId) revealProductionNode(run.projectId, targetJob.nodeId)
      await alertDialog({
        title: t('generationCommon.production.reconcile.title'),
        message: t('generationCommon.production.reconcile.message', {
          provider: targetJob?.provider || t('generationCommon.production.reconcile.unknownProvider'),
          taskId: targetJob?.providerTaskId || t('generationCommon.production.reconcile.noTaskId'),
        }),
      })
      return
    }

    const gate = run.gates.find((item) => item.gateId === view?.targetId && item.status === 'waiting')
      ?? run.gates.find((item) => item.status === 'waiting')
    if (!gate) return
    try {
      await productionRunApi.command(run.projectId, run.runId, {
        commandId: globalThis.crypto.randomUUID(),
        expectedRevision: run.revision,
        type: 'gate.decide',
        payload: { gateId: gate.gateId, status: 'approved' },
        issuedAt: new Date().toISOString(),
      })
      await useProductionRunStore.getState().load(run.projectId)
    } catch (error) {
      await alertDialog({
        title: t('generationCommon.production.gate.failed'),
        message: error instanceof Error ? error.message : String(error),
      })
    }
  }, [production.run, t, view?.targetId])

  return { production, view, onPrimaryAction }
}
