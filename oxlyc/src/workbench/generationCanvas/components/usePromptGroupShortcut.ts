import React from 'react'
import { useTranslation } from 'react-i18next'
import { promptDialog } from '../../../design'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'

export function nextUnnamedGroupName(existingNames: readonly string[], renderName: (index: number) => string): string {
  const names = new Set(existingNames.map((name) => name.trim()))
  let index = 1
  while (names.has(renderName(index))) index += 1
  return renderName(index)
}

export function usePromptGroupShortcut(categoryId: string): () => void {
  const { t } = useTranslation()
  const groupSelectedNodes = useGenerationCanvasStore((state) => state.groupSelectedNodes)

  return React.useCallback(() => {
    const existingNames = useGenerationCanvasStore.getState().groups
      .filter((group) => group.categoryId === categoryId)
      .map((group) => group.name)
    const fallbackName = nextUnnamedGroupName(
      existingNames,
      (index) => t('generationCommon.canvas.group.unnamed', { index }),
    )
    void promptDialog({
      title: t('generationCommon.canvas.group.namePromptTitle'),
      message: t('generationCommon.canvas.group.namePromptMessage', { name: fallbackName }),
      placeholder: t('generationCommon.canvas.group.namePromptPlaceholder'),
      confirmLabel: t('generationCommon.canvas.group.namePromptConfirm'),
    }).then((value) => {
      groupSelectedNodes(categoryId, value?.trim() || fallbackName)
    })
  }, [categoryId, groupSelectedNodes, t])
}
