import React from 'react'
import { useTranslation } from 'react-i18next'
import { alertDialog, confirmDialog } from '../../design'
import { useWorkbenchStore } from '../workbenchStore'
import { isCreationProjectReady } from './creationBackgroundTurn'
import { extractWorkbenchDocumentText } from './creationAiModes'
import { scriptTextToTiptapContent } from './scriptOutline'

export function useScriptImport(projectId: string, onLoaded: () => void) {
  const { t } = useTranslation()
  const [importing, setImporting] = React.useState(false)
  const importScript = async (): Promise<void> => {
    if (!window.oxlycDesktop?.script?.import || importing) return
    const doc = useWorkbenchStore.getState().workbenchDocument
    if (extractWorkbenchDocumentText(doc) || doc.canvasLinks?.length) {
      const confirmed = await confirmDialog({
        title: t('creationOutline.importTitle'),
        message: t('creationOutline.replaceMessage'),
        confirmLabel: t('creationOutline.continueImport'),
        cancelLabel: t('common.cancel'),
      })
      if (!confirmed) return
    }
    setImporting(true)
    try {
      const result = await window.oxlycDesktop.script.import()
      if (!result.ok) {
        await alertDialog({ title: t('creationOutline.importFailed'), message: result.error || t('creationOutline.readFailed') })
        return
      }
      if (result.canceled || !result.text) return
      if (!isCreationProjectReady(projectId) || useWorkbenchStore.getState().workbenchDocument !== doc) {
        await alertDialog({ title: t('creationOutline.importFailed'), message: t('creationAi.studio.stale') })
        return
      }
      const title = (result.fileName || t('creationOutline.importTitle')).replace(/\.[^.]+$/, '')
      useWorkbenchStore.getState().setWorkbenchDocument({
        version: 1,
        title,
        contentJson: { type: 'doc', content: scriptTextToTiptapContent(result.text) },
        updatedAt: Date.now(),
      })
      onLoaded()
    } catch (error) {
      await alertDialog({ title: t('creationOutline.importFailed'), message: error instanceof Error ? error.message : String(error) })
    } finally {
      setImporting(false)
    }
  }

  return { importing, importScript }
}
