import i18n from '../../../i18n'
import { useCanvasPerformanceStore } from '../../../media/canvasPerformanceStore'
import { toast } from '../../../ui/toast'
import { useWorkbenchStore } from '../../workbenchStore'
import { LEGACY_FOCUS_GENERATION_NODE_EVENT } from '../agent/canvasChatReferences'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { localNodeThumbnail, paintNodeThumbnail } from './nodeThumbnail'
import { categoryNodeName } from './categoryNodeName'

export const CATEGORY_MOVE_EVENT = 'oxlyc-category-move'

export type CategoryMoveNotice = {
  categoryId: string
  categoryLabel: string
  clearedOnly: boolean
  count: number
  skipped: number
  previousCopy: boolean
  nodeId: string
  title: string
  originalTitle: string
  thumbnail?: HTMLCanvasElement
  origin: DOMRect
  canUndo: () => boolean
}

export function focusCategoryNode(nodeId: string) {
  window.dispatchEvent(new CustomEvent(LEGACY_FOCUS_GENERATION_NODE_EVENT, { detail: { nodeId } }))
}

type MoveRequest = {
  source: HTMLElement
  sourceCategory: string
  nodeIds: string[]
  id: string
  label: string
}

export function moveCategoryNodes({ source, sourceCategory, nodeIds, id, label }: MoveRequest) {
  const stage = source.closest<HTMLElement>('.generation-canvas-v2__stage')
  const store = useGenerationCanvasStore.getState()
  const selected = new Set(nodeIds)
  const targets = store.nodes.filter(node => selected.has(node.id) && (node.categoryId || 'shots') === sourceCategory)
  if (!stage?.isConnected || useWorkbenchStore.getState().activeCategoryId !== sourceCategory || !targets.length) return
  const origin = source.getBoundingClientRect()
  const { movedIds, skippedIds, lockedIds, canUndo } = store.moveNodesToCategory(targets.map(node => node.id), id)
  if (!movedIds.length) {
    toast(i18n.t(lockedIds.length ? 'generationCommon.nodeTag.locked' : 'generationCommon.nodeTag.unavailable'), 'warning')
    return
  }

  // React flushes the menu gesture after the click. Borrow just one already decoded
  // image while the old card is mounted, even when moving a large selection.
  const sourceId = source.dataset.nodeId
  const nodeId = sourceId && movedIds.includes(sourceId) ? sourceId : movedIds[0]
  const node = targets.find(node => node.id === nodeId)!
  // A pre-existing mirror may already be on the destination board. Do not infer
  // duplicates from titles: independent nodes are allowed to have the same name.
  const moved = new Set(movedIds)
  const families = new Set(targets.filter(item => moved.has(item.id)).map(item => item.meta?.classificationMirrorOf || item.id))
  const previousCopy = id !== sourceCategory && store.nodes.some(item =>
    (item.categoryId || 'shots') === id && families.has(item.meta?.classificationMirrorOf || item.id))
  let thumbnail: HTMLCanvasElement | undefined
  if (node.result?.type === 'image') {
    const card = stage.querySelector<HTMLElement>(`.generation-canvas-v2-node[data-node-id="${CSS.escape(nodeId)}"]`)
    const cached = node.result.url ? useCanvasPerformanceStore.getState().entries[node.result.url]?.result?.url : undefined
    const canvas = document.createElement('canvas')
    if (paintNodeThumbnail(canvas, nodeId, node.result, localNodeThumbnail(node.result, cached), card)) thumbnail = canvas
  }
  stage.dispatchEvent(new CustomEvent<CategoryMoveNotice>(CATEGORY_MOVE_EVENT, { detail: {
    categoryId: id, categoryLabel: label, clearedOnly: sourceCategory === id,
    count: movedIds.length, skipped: skippedIds.length, previousCopy, nodeId,
    title: categoryNodeName(node), originalTitle: node.title, thumbnail, origin, canUndo,
  } }))
}
