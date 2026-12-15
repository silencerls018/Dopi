import { create } from 'zustand'
import i18n from '../../../i18n'
import { toast } from '../../../ui/toast'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import type { SelectionTidyMode, SelectionTidyResult } from '../store/selectionSquareLayout'

export const useSelectionTidyFeedback = create<{
  result: SelectionTidyResult | null
  animating: boolean
}>(() => ({ result: null, animating: false }))

let animationTimer: ReturnType<typeof setTimeout> | undefined
let previewTimer: ReturnType<typeof setTimeout> | undefined

export function clearSelectionTidyFeedback(): void {
  clearTimeout(animationTimer)
  clearTimeout(previewTimer)
  useSelectionTidyFeedback.setState({ result: null, animating: false })
}

/** Toolbar and right-click both execute this live, single-undo action. */
export function runSelectionTidy(nodeIds: readonly string[], mode: SelectionTidyMode): void {
  clearSelectionTidyFeedback()
  let result: SelectionTidyResult
  try {
    result = useGenerationCanvasStore.getState().tidySelectedNodes(nodeIds, mode)
  } catch (error) {
    toast(error instanceof Error ? error.message : String(error), 'error')
    return
  }
  const kept = result.protectedCount
    ? i18n.t('generationCommon.selectionTidy.protected', { count: result.protectedCount }) : ''
  if (!result.layout) {
    toast([kept, i18n.t('generationCommon.selectionTidy.needTwo')].filter(Boolean).join(' · '), 'info')
    return
  }
  const skipped = result.protectedCount === result.skipped ? kept
    : i18n.t('generationCommon.selectionTidy.skipped', { count: result.skipped })
  if (!result.changed) {
    toast([i18n.t('generationCommon.canvas.tidyUnchanged'), skipped].filter(Boolean).join(' · '), 'info')
    return
  }
  if (skipped) toast(skipped, 'info')
  useSelectionTidyFeedback.setState({ result, animating: result.changed })
  animationTimer = setTimeout(() => useSelectionTidyFeedback.setState({ animating: false }), 600)
  previewTimer = setTimeout(clearSelectionTidyFeedback, 2400)
}
