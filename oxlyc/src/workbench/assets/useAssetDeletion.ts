import React from 'react'
import { useTranslation } from 'react-i18next'
import { confirmDialog } from '../../design'
import { toast } from '../../ui/toast'
import { getDesktopActiveProjectId } from '../../desktop/activeProject'
import { useProjectCanvasStore } from '../project/projectCanvasStore'
import type { AssetRef } from './assetTypes'
import { AssetStillReferencedError, deleteConfirmedLibraryAsset } from './deleteAssetResult'

/** Shared confirmation, persistence and file refresh for library deletion entry points. */
export function useAssetDeletion(projectId: string | null, refresh: () => void) {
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
    const deleted: string[] = []
    let failedFiles = 0
    let started = false
    try {
      const confirmed = await confirmDialog({
        title: t('assetLibrary.confirmDeleteTitle', { count: targets.length }),
        message: t('assetLibrary.confirmDeleteMessage'),
        items: targets.map(asset => asset.name),
        confirmLabel: t('assetLibrary.delete'),
        danger: true,
      })
      if (!confirmed) return []
      for (const asset of targets) {
        const project = useProjectCanvasStore.getState()
        if (getDesktopActiveProjectId() !== activeProject || project.projectId !== projectId || project.activeCanvasId !== activeCanvas) break
        started = true
        const outcome = await deleteConfirmedLibraryAsset(asset, projectId)
        failedFiles += outcome.failedFileCount
        if (outcome.removedResultCount > 0 || outcome.deletedFileCount > 0) deleted.push(asset.id)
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
      busy.current = false
      if (started) refresh()
    }
    return deleted
  }, [projectId, refresh, t])
}
