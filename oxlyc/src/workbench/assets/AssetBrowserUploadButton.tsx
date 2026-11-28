import React from 'react'
import { IconUpload } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { OxlycLoadingMark } from '../../design'
import { toast } from '../../ui/toast'
import { cn } from '../../utils/cn'
import { acceptAttrForKinds } from '../../../electron/assets/mediaTypes'
import { acceptedKindsForBrowserTab, type AssetBrowserTab } from './assetBrowserModel'
import { uploadAssetsForBrowserTab } from './assetBrowserUpload'
import type { AssetRef } from './assetTypes'
import type { AssetKind } from './assetTypes'

export function AssetBrowserUploadButton({
  tab,
  projectId,
  projectAssets,
  refresh,
  allowedKinds,
}: {
  tab: AssetBrowserTab
  projectId: string | null
  projectAssets: readonly AssetRef[]
  refresh: () => void
  allowedKinds?: readonly AssetKind[]
}): JSX.Element {
  const { t } = useTranslation()
  const inputRef = React.useRef<HTMLInputElement>(null)
  const [uploading, setUploading] = React.useState(false)
  const category = t(`assetLibrary.picker.tabs.${tab}`)
  const allowed = React.useMemo(() => allowedKinds?.length ? new Set(allowedKinds) : null, [allowedKinds])
  const uploadKinds = React.useMemo(
    () => acceptedKindsForBrowserTab(tab).filter((kind) => !allowed || allowed.has(kind)),
    [allowed, tab],
  )
  const accept = acceptAttrForKinds([...uploadKinds])

  const upload = React.useCallback(async (files: File[]) => {
    if (!projectId) {
      toast(t('assetLibrary.picker.projectRequired'), 'warning')
      return
    }
    setUploading(true)
    try {
      const result = await uploadAssetsForBrowserTab(files, { tab, projectId, projectAssets, allowedKinds })
      refresh()
      if (result.uploadedCount > 0) toast(t('assetLibrary.picker.uploadComplete', { count: result.uploadedCount }), 'success')
      if (result.reusedCount > 0) toast(t('assetLibrary.picker.uploadReused', { count: result.reusedCount }), 'info')
      if (result.skippedDuplicateCount > 0) toast(t('assetLibrary.skippedDuplicate', { count: result.skippedDuplicateCount }), 'info')
      if (result.skippedTooLargeCount > 0) toast(t('assetLibrary.skippedTooLarge', { count: result.skippedTooLargeCount }), 'warning')
      if (result.skippedTypeCount > 0) toast(t('assetLibrary.skippedUnsupported', { count: result.skippedTypeCount }), 'warning')
      if (result.failedCount > 0) toast(t('assetLibrary.picker.uploadFailedCount', { count: result.failedCount }), 'error')
    } finally {
      setUploading(false)
    }
  }, [allowedKinds, projectAssets, projectId, refresh, t, tab])

  return (
    <>
      <button
        type="button"
        disabled={uploading || uploadKinds.length === 0}
        aria-label={t('assetLibrary.picker.uploadToCategory', { category })}
        title={t('assetLibrary.picker.uploadToCategory', { category })}
        onClick={() => inputRef.current?.click()}
        className={cn(
          'inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-oxlyc px-3 text-caption font-semibold',
          'bg-oxlyc-accent text-oxlyc-bg transition-colors hover:opacity-90',
          uploading && 'cursor-wait opacity-60',
          uploadKinds.length === 0 && 'cursor-not-allowed opacity-30',
        )}
      >
        {uploading ? <OxlycLoadingMark size={14} label={t('assetLibrary.picker.uploading')} /> : <IconUpload size={14} aria-hidden="true" />}
        {uploading ? t('assetLibrary.picker.uploadingEllipsis') : t('assetLibrary.upload')}
      </button>
      <input
        ref={inputRef}
        type="file"
        multiple
        accept={accept}
        disabled={uploading}
        className="absolute h-px w-px overflow-hidden opacity-0 pointer-events-none"
        onChange={(event) => {
          const files = Array.from(event.currentTarget.files || [])
          event.currentTarget.value = ''
          if (files.length) void upload(files)
        }}
      />
    </>
  )
}
