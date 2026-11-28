import React from 'react'
import { useTranslation } from 'react-i18next'
import { uiText } from '../../../electron/i18n/uiText'
import { confirmDialog } from '../../design'
import { toast } from '../../ui/toast'
import { getDesktopActiveProjectId } from '../../desktop/activeProject'
import { useProjectCanvasStore } from '../project/projectCanvasStore'
import type { AssetRef } from './assetTypes'
import { AssetStillReferencedError, deleteAssetResult } from './deleteAssetResult'

/** Shared confirmation, persistence and file refresh for library deletion entry points. */
export function useAssetDeletion(projectId: string | null, refresh: () => void) {
  const { t } = useTranslation()
  const busy = React.useRef(false)
  return React.useCallback(async (assets: AssetRef[]): Promise<string[]> => {
    if (busy.current || !assets.length) return []
    if (assets.some(asset => asset.otherCanvas)) {
      toast(uiText('switchToTheAssetSCanvasBeforeDeleting'), 'info')
      return []
    }
    busy.current = true
    const activeProject = getDesktopActiveProjectId()
    const activeCanvas = useProjectCanvasStore.getState().activeCanvasId
    const deleted: string[] = []
    let failedFiles = 0
    try {
      const confirmed = await confirmDialog({
        title: t('assetLibrary.confirmDeleteTitle', { count: assets.length }),
        message: t('assetLibrary.confirmDeleteMessage'),
        confirmLabel: t('assetLibrary.delete'),
        danger: true,
      })
      if (!confirmed) return []
      for (const asset of assets) {
        if (getDesktopActiveProjectId() !== activeProject || useProjectCanvasStore.getState().activeCanvasId !== activeCanvas) break
        const outcome = await deleteAssetResult(asset, projectId || '')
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
        toast(t('assetLibrary.deleteFailed'), 'error')
      }
    } finally {
      refresh()
      busy.current = false
    }
    return deleted
  }, [projectId, refresh, t])
}
