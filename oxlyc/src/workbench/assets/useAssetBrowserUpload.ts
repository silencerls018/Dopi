import React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from '../../ui/toast'
import { acceptAttrForKinds } from '../../../electron/assets/mediaTypes'
import { acceptedKindsForBrowserTab, type AssetBrowserTab } from './assetBrowserModel'
import { uploadAssetsForBrowserTab } from './assetBrowserUpload'
import { mediaDropHandlers } from './mediaDropHandlers'
import type { AssetKind, AssetRef } from './assetTypes'

export function useAssetBrowserUpload({
  tab,
  projectId,
  projectAssets,
  refresh,
  allowedKinds,
  query, setQuery, canvasOnly, setCanvasOnly, scrollElement,
}: {
  tab: AssetBrowserTab
  projectId: string | null
  projectAssets: readonly AssetRef[]
  refresh: () => void
  allowedKinds?: readonly AssetKind[]
  query: string
  setQuery: (query: string) => void
  canvasOnly: boolean
  setCanvasOnly: (canvasOnly: boolean) => void
  scrollElement: HTMLElement | null
}) {
  const { t } = useTranslation()
  const [uploading, setUploading] = React.useState(false)
  const category = t(`assetLibrary.picker.tabs.${tab}`)
  const allowed = React.useMemo(() => allowedKinds?.length ? new Set(allowedKinds) : null, [allowedKinds])
  const uploadKinds = React.useMemo(
    () => acceptedKindsForBrowserTab(tab).filter((kind) => !allowed || allowed.has(kind)),
    [allowed, tab],
  )
  const accept = acceptAttrForKinds([...uploadKinds])

  const view = React.useMemo(() => ({ tab, projectId, query, canvasOnly }), [tab, projectId, query, canvasOnly])
  const current = React.useRef(view)
  React.useLayoutEffect(() => { current.current = view }, [view])
  const upload = async (files: File[]) => {
    if (!projectId) {
      toast(t('assetLibrary.picker.projectRequired'), 'warning')
      return
    }
    setUploading(true)
    try {
      const result = await uploadAssetsForBrowserTab(files, { tab, projectId, projectAssets, allowedKinds })
      refresh()
      if (result.uploadedCount && current.current === view && scrollElement?.isConnected) {
        if (query) setQuery('')
        if (canvasOnly && !result.createdReferenceCount) setCanvasOnly(false)
        scrollElement.scrollTop = 0
      }
      if (result.uploadedCount > 0) toast(t('assetLibrary.picker.uploadComplete', { count: result.uploadedCount }), 'success')
      if (result.reusedCount > 0) toast(t('assetLibrary.picker.uploadReused', { count: result.reusedCount }), 'info')
      if (result.skippedDuplicateCount > 0) toast(t('assetLibrary.skippedDuplicate', { count: result.skippedDuplicateCount }), 'info')
      if (result.skippedTooLargeCount > 0) toast(t('assetLibrary.skippedTooLarge', { count: result.skippedTooLargeCount }), 'warning')
      if (result.skippedTypeCount > 0) toast(t('assetLibrary.skippedUnsupported', { count: result.skippedTypeCount }), 'warning')
      if (result.failedCount > 0) toast(t('assetLibrary.picker.uploadFailedCount', { count: result.failedCount }), 'error')
    } catch (error) {
      console.error('asset browser upload failed', error)
      toast(t('assetLibrary.importFailed'), 'error')
    } finally {
      setUploading(false)
    }
  }
  const disabled = uploading || uploadKinds.length === 0
  const dropHandlers = mediaDropHandlers(event => {
    const files = Array.from(event.dataTransfer.files)
    if (files.length) void upload(files)
    else toast(t('assetLibrary.importFailed'), 'error')
  }, { disabled })
  return { dropHandlers, buttonProps: { disabled, uploading, category, accept, upload } }
}
