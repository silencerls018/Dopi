import i18n from '../../../i18n'
import { toast } from '../../../ui/toast'
import { showUndoToast } from '../../../utils/showUndoToast'
import { useWorkbenchStore } from '../../workbenchStore'
import { captureUndoGuard } from '../events/canvasUndoJournal'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { getCollapsedGroupNodeIds } from './generationCanvasGeometry'

/** Keyboard and context menu share one deletion. A Shift selection may span
 * categories, and Ctrl+A includes nodes inside collapsed groups. Offscreen
 * nodes in the same category still belong to the selection. */
export function deleteCanvasSelection(categoryId: string, menuIds?: readonly string[]) {
  const canvas = useGenerationCanvasStore.getState()
  if (useWorkbenchStore.getState().activeCategoryId !== categoryId) return
  const requested = new Set(menuIds ?? canvas.selectedNodeIds)
  if (!requested.size) return
  const hidden = getCollapsedGroupNodeIds(canvas.groups.filter(group => group.categoryId === categoryId))
  const ids: string[] = []
  let locked = 0
  for (const node of canvas.nodes) {
    if (!requested.has(node.id) || (node.categoryId || 'shots') !== categoryId || hidden.has(node.id)) continue
    if (node.locked) locked++
    else ids.push(node.id)
  }
  if (!ids.length && !locked) return
  const count = ids.length ? canvas.deleteSelectedNodes(ids) : 0
  const kept = locked ? i18n.t('generationCommon.canvas.keptLockedNodes', { count: locked }) : ''
  if (!count) {
    if (kept) toast(kept, 'info')
    return
  }
  if (count + locked < 2) return
  const canUndo = captureUndoGuard()
  showUndoToast({
    message: [i18n.t('generationCommon.canvas.deletedNodesUndo', { count }), kept].filter(Boolean).join(' · '),
    onUndo: () => {
      if (canUndo()) canvas.undo()
      else toast(i18n.t('generationCommon.canvas.deleteUndoExpired'), 'info')
    },
  })
}
