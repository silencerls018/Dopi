import React from 'react'
import { IconUpload } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { OxlycLoadingMark } from '../../design'
import { cn } from '../../utils/cn'
import type { useAssetBrowserUpload } from './useAssetBrowserUpload'

export function AssetBrowserUploadButton({ disabled, uploading, category, accept, upload }:
  ReturnType<typeof useAssetBrowserUpload>['buttonProps']): React.JSX.Element {
  const { t } = useTranslation()
  const inputRef = React.useRef<HTMLInputElement>(null)
  return (
    <>
      <button
        type="button"
        disabled={disabled}
        aria-label={t('assetLibrary.picker.uploadToCategory', { category })}
        title={t('assetLibrary.picker.uploadToCategory', { category })}
        onClick={() => inputRef.current?.click()}
        className={cn(
          'inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-oxlyc px-3 text-caption font-semibold',
          'bg-oxlyc-accent text-oxlyc-bg transition-colors hover:opacity-90',
          uploading && 'cursor-wait opacity-60',
          disabled && !uploading && 'cursor-not-allowed opacity-30',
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
