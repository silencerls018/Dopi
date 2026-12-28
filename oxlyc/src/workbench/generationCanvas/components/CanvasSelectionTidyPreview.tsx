import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { clearSelectionTidyFeedback, useSelectionTidyFeedback } from './selectionTidyFeedback'

export function CanvasSelectionTidyPreview({ categoryId }: { categoryId: string }): React.JSX.Element | null {
  const { t } = useTranslation()
  const result = useSelectionTidyFeedback(state => state.result)
  useEffect(() => {
    if (!result?.layout) return
    if (result.categoryId !== categoryId) { clearSelectionTidyFeedback(); return }
    const initialState = useGenerationCanvasStore.getState()
    const initialSelection = initialState.selectedNodeIds
    let previousNodes = initialState.nodes
    const clear = () => clearSelectionTidyFeedback()
    const unsubscribe = useGenerationCanvasStore.subscribe(state => {
      if (state.selectedNodeIds !== initialSelection) { clear(); return }
      if (state.nodes === previousNodes) return
      previousNodes = state.nodes
      const nodesById = new Map(state.nodes.map(node => [node.id, node]))
      if ([...result.layout!.positions].some(([id, position]) => {
        const node = nodesById.get(id)
        return !node || node.position.x !== position.x || node.position.y !== position.y
      })) clear()
    })
    window.addEventListener('pointerdown', clear, true)
    window.addEventListener('keydown', clear)
    return () => {
      unsubscribe()
      window.removeEventListener('pointerdown', clear, true)
      window.removeEventListener('keydown', clear)
    }
  }, [result, categoryId])
  useEffect(() => clearSelectionTidyFeedback, [])
  if (!result?.layout || result.categoryId !== categoryId) return null
  const { bounds, columns } = result.layout
  return <div data-selection-tidy-preview="true" className="pointer-events-none absolute border-2 border-dashed border-oxlyc-accent rounded-oxlyc"
    style={{ left: bounds.x, top: bounds.y, width: bounds.width, height: bounds.height }}>
    <span className="absolute top-full left-0 mt-2 whitespace-nowrap rounded-oxlyc-sm bg-oxlyc-paper px-2 py-1 text-caption text-oxlyc-accent">
      {t('generationCommon.selectionTidy.preview', { count: result.count, columns })}
    </span>
  </div>
}
