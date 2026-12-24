import React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from '../../../ui/toast'
import { currentImportTarget, importLocalMediaFilesToGenerationCanvas, type CanvasMediaImportOptions } from '../adapters/assetImportAdapter'
import type { CanvasContextNodeMenu } from './useCanvasContextNodeMenu'
import { categoryAllowsCreation, categoryImportRestrictionKey, categoryUploadAccept } from '../model/categoryCreationPolicy'
import { dropKindFromFile } from '../model/nodeAssetDrop'
import { isScriptCanvasFile } from '../model/scriptDocument'
import { importScriptFilesToCanvas } from './canvasScriptDrop'
import { SCRIPT_FILE_ACCEPT } from '../../../../electron/shared/scriptFiles'

export function useCanvasContextUpload(activeCategoryId: string | undefined, mediaImport?: CanvasMediaImportOptions) {
  const { t } = useTranslation()
  const inputRef = React.useRef<HTMLInputElement | null>(null)
  const targetRef = React.useRef<{
    basePosition: { x: number; y: number }
    categoryId?: string
    isCurrent: () => boolean
  } | null>(null)

  const open = React.useCallback((menu: CanvasContextNodeMenu, documentsOnly = false) => {
    const input = inputRef.current
    if (!input) return
    input.accept = documentsOnly ? SCRIPT_FILE_ACCEPT : categoryUploadAccept(activeCategoryId)
    targetRef.current = {
      basePosition: { x: menu.canvasX, y: menu.canvasY }, categoryId: activeCategoryId,
      isCurrent: currentImportTarget().isCurrent,
    }
    input.click()
  }, [activeCategoryId])

  const onChange = React.useCallback(async (event: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFiles = Array.from(event.currentTarget.files || [])
    event.currentTarget.value = ''
    const target = targetRef.current
    targetRef.current = null
    if (!target?.isCurrent() || selectedFiles.length === 0) return
    const { basePosition, categoryId } = target
    // The file dialog's accept filter is only a hint; enforce the rule before uploading.
    const allowed = selectedFiles.filter(file => categoryAllowsCreation(categoryId, isScriptCanvasFile(file) ? 'text' : dropKindFromFile(file)))
    if (allowed.length !== selectedFiles.length) toast(t(categoryImportRestrictionKey(categoryId)), 'info')
    const documents = allowed.filter(isScriptCanvasFile)
    const files = allowed.filter(file => !isScriptCanvasFile(file))
    // Plan media after the document icons exist so both batches can share the click anchor.
    if (documents.length) {
      try {
        await importScriptFilesToCanvas(documents, { basePosition, categoryId, select: true })
      } catch {
        toast(t('generationCommon.canvas.importFailed', { count: documents.length }), 'error')
      }
    }
    if (!files.length || !target.isCurrent()) return
    try {
      const result = await importLocalMediaFilesToGenerationCanvas(files, {
        ...mediaImport,
        basePosition, categoryId, exactPosition: !documents.length && files.length === 1,
      })
      if (!target.isCurrent()) return
      const successCount = result.created.length - result.failedCount
      if (successCount > 0) {
        toast(
          successCount === 1
            ? t('generationCommon.canvas.importedOne')
            : t('generationCommon.canvas.importedMany', { count: successCount }),
          'success',
        )
      } else if (!result.failedCount && !result.skippedTooLargeCount) {
        toast(t('generationCommon.canvas.noImportableAssets'), 'info')
      }
      const notes: string[] = []
      if (result.skippedTooLargeCount > 0) notes.push(t('generationCommon.canvas.importSkippedTooLarge', { count: result.skippedTooLargeCount }))
      if (result.failedCount > 0) notes.push(t('generationCommon.canvas.importFailed', { count: result.failedCount }))
      if (notes.length) toast(notes.join('；'), result.failedCount > 0 ? 'error' : 'info')
    } catch {
      toast(t('generationCommon.canvas.importFailed', { count: files.length }), 'error')
    }
  }, [mediaImport, t])

  return { inputRef, open, onChange, accept: categoryUploadAccept(activeCategoryId) }
}
