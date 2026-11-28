import React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from '../../../ui/toast'
import { importLocalMediaFilesToGenerationCanvas } from '../adapters/assetImportAdapter'
import type { CanvasContextNodeMenu } from './useCanvasContextNodeMenu'
import { categoryAllowsCreation, categoryImportRestrictionKey, categoryUploadAccept } from '../model/categoryCreationPolicy'
import { dropKindFromFile } from '../model/nodeAssetDrop'

export function useCanvasContextUpload(activeCategoryId: string | undefined) {
  const { t } = useTranslation()
  const inputRef = React.useRef<HTMLInputElement | null>(null)
  const targetRef = React.useRef<{ basePosition: { x: number; y: number }; categoryId?: string } | null>(null)

  const open = React.useCallback((menu: CanvasContextNodeMenu) => {
    targetRef.current = { basePosition: { x: menu.canvasX, y: menu.canvasY }, categoryId: activeCategoryId }
    inputRef.current?.click()
  }, [activeCategoryId])

  const onChange = React.useCallback((event: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFiles = Array.from(event.currentTarget.files || [])
    event.currentTarget.value = ''
    const target = targetRef.current
    targetRef.current = null
    if (!target || selectedFiles.length === 0) return
    const { basePosition, categoryId } = target
    // The file dialog's accept filter is only a hint; enforce the rule before uploading.
    const files = selectedFiles.filter((file) => categoryAllowsCreation(categoryId, dropKindFromFile(file)))
    if (files.length !== selectedFiles.length) toast(t(categoryImportRestrictionKey(categoryId)), 'info')
    if (!files.length) return
    void importLocalMediaFilesToGenerationCanvas(files, {
      basePosition,
      categoryId,
      exactPosition: true,
    }).then((result) => {
      if (result.created.length > 0) {
        toast(
          result.created.length === 1
            ? t('generationCommon.canvas.importedOne')
            : t('generationCommon.canvas.importedMany', { count: result.created.length }),
          'success',
        )
      } else {
        toast(t('generationCommon.canvas.noImportableAssets'), 'info')
      }
      const notes: string[] = []
      if (result.skippedTooLargeCount > 0) notes.push(t('generationCommon.canvas.importSkippedTooLarge', { count: result.skippedTooLargeCount }))
      if (result.failedCount > 0) notes.push(t('generationCommon.canvas.importFailed', { count: result.failedCount }))
      if (notes.length) toast(notes.join('；'), result.failedCount > 0 ? 'error' : 'info')
    }).catch(() => {
      toast(t('generationCommon.canvas.importFailed', { count: files.length }), 'error')
    })
  }, [t])

  return { inputRef, open, onChange, accept: categoryUploadAccept(activeCategoryId) }
}
