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
  const result = useGenerationCanvasStore.getState().tidySelectedNodes(nodeIds, mode)
  if (!result.layout) {
    toast(i18n.t('generationCommon.selectionTidy.needTwo'), 'info')
    return
  }
  if (result.skipped) toast(i18n.t('generationCommon.selectionTidy.skipped', { count: result.skipped }), 'info')
  useSelectionTidyFeedback.setState({ result, animating: result.changed })
  animationTimer = setTimeout(() => useSelectionTidyFeedback.setState({ animating: false }), 600)
  previewTimer = setTimeout(clearSelectionTidyFeedback, 2400)
}
