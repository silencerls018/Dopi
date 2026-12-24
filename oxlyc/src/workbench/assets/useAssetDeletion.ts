import React from 'react'
import { useTranslation } from 'react-i18next'
import { confirmDialog } from '../../design'
import { toast } from '../../ui/toast'
import { parseOxlycLocalAssetUrl } from '../../../electron/shared/oxlycLocalAssetUrl'
import { getDesktopActiveProjectId } from '../../desktop/activeProject'
import { useProjectCanvasStore } from '../project/projectCanvasStore'
import type { AssetRef } from './assetTypes'
import { AssetStillReferencedError, deleteConfirmedAudioBatch, deleteConfirmedLibraryAsset } from './deleteAssetResult'

/** Shared confirmation, persistence and file refresh for library deletion entry points. */
export function useAssetDeletion(projectId: string | null, refresh: () => void | Promise<void>, onPendingAudio?: (assets: AssetRef[]) => void) {
  const { t } = useTranslation()
  const busy = React.useRef(false)
  return React.useCallback(async (assets: AssetRef[]): Promise<string[]> => {
    if (busy.current || !assets.length) return []
    if (!projectId || projectId !== useProjectCanvasStore.getState().projectId) {
      toast(t('assetLibrary.deleteNoProject'), 'warning')
      return []
    }
    busy.current = true
    const activeProject = getDesktopActiveProjectId()
    const activeCanvas = useProjectCanvasStore.getState().activeCanvasId
    const targets = assets.map(asset => ({ ...asset, origin: { ...asset.origin } }))
    const localAudio = targets.every(asset => asset.kind === 'audio' && parseOxlycLocalAssetUrl(asset.renderUrl)?.projectId === projectId)
    const deleted: string[] = []
    let failedFiles = 0
    let started = false
    try {
      const confirmed = await confirmDialog({
        title: t('assetLibrary.confirmDeleteTitle', { count: targets.length }),
        message: t(localAudio ? 'assetLibrary.confirmDeleteAudio' : 'assetLibrary.confirmDeleteMessage'),
        items: targets.map(asset => asset.name),
        confirmLabel: t('assetLibrary.delete'),
        danger: true,
      })
      if (!confirmed) return []
      const stillHere = () => {
        const project = useProjectCanvasStore.getState()
        return getDesktopActiveProjectId() === activeProject && project.projectId === projectId && project.activeCanvasId === activeCanvas
      }
      if (!stillHere()) return []
      started = true
      if (localAudio) onPendingAudio?.(targets)
      if (localAudio && targets.length > 1) {
        const outcome = await deleteConfirmedAudioBatch(targets, projectId, activeCanvas)
        failedFiles = outcome.failedFileCount
        const failed = new Set(outcome.failedAssetIds)
        for (const asset of targets) if (!failed.has(asset.id)) deleted.push(asset.id)
      } else {
        for (const asset of targets) {
          if (!stillHere()) break
          const outcome = await deleteConfirmedLibraryAsset(asset, projectId)
          failedFiles += outcome.failedFileCount
          if (outcome.removedResultCount > 0 || outcome.deletedFileCount > 0) deleted.push(asset.id)
        }
      }
      if (failedFiles) toast(t('assetLibrary.failedFiles', { count: failedFiles }), 'warning')
      else if (deleted.length) toast(t('assetLibrary.deletedProjectAssets', { count: deleted.length }), 'success')
      else toast(t('assetLibrary.cannotDeleteSelected'), 'warning')
    } catch (error) {
      if (error instanceof AssetStillReferencedError) toast(t('assetLibrary.stillReferenced'), 'warning')
      else {
        console.error('delete asset from library failed', error)
        toast(t(error instanceof AggregateError ? 'assetLibrary.deleteRollbackFailed' : 'assetLibrary.deleteFailed'), 'error')
      }
    } finally {
      try {
        if (started) await refresh()
      } finally {
        if (started && localAudio) onPendingAudio?.([])
        busy.current = false
      }
    }
    return deleted
  }, [projectId, refresh, onPendingAudio, t])
}
