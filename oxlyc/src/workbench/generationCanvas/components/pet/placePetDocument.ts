import { toast } from '../../../../ui/toast'
import i18n from '../../../../i18n'
import { readScriptFile } from '../../../dramaAssets/readScriptFile'
import { useProjectCanvasStore } from '../../../project/projectCanvasStore'
import { useWorkbenchStore } from '../../../workbenchStore'
import { currentImportTarget } from '../../adapters/assetImportAdapter'
import { categoryAllowsCreation } from '../../model/categoryCreationPolicy'
import { isScriptCanvasFile, isScriptDocumentNode, SCRIPT_ICON_SIZE, scriptDocumentTitle } from '../../model/scriptDocument'
import { useGenerationCanvasStore } from '../../store/generationCanvasStore'
import { getGenerationNodeFootprintSize } from '../../model/generationNodeKinds'
import { addHostedScriptDocument } from '../canvasScriptDrop'
import { measureGarden } from './petStage'

type Drop = {
  file: File; url: string; projectId: string; canvasId: string; categoryId?: string
  host: HTMLElement; actor?: HTMLButtonElement
}

/** Work in stage coordinates, even when a desktop UI scale is applied above the canvas. */
function besideActor(host: HTMLElement, actor?: HTMLButtonElement) {
  const stage = host.querySelector<HTMLElement>('.generation-canvas-v2[data-oxlyc-generation-canvas-import-target=true] .generation-canvas-v2__stage')
  if (!stage || !stage.clientWidth || !stage.clientHeight) return
  const rect = stage.getBoundingClientRect()
  const scale = rect.width / stage.clientWidth || 1
  const pet = actor?.isConnected ? actor.getBoundingClientRect() : rect
  const x = (pet.left + pet.width / 2 - rect.left) / scale
  const y = (pet.top + pet.height / 2 - rect.top) / scale
  // The shared store can lag a live pan or the category camera restoration.
  const layer = stage.querySelector<HTMLElement>('.generation-canvas-v2__canvas')
  if (!layer) return
  const view = new DOMMatrixReadOnly(layer.style.transform)
  const canvasZoom = view.a
  const canvasOffset = { x: view.e, y: view.f }
  if (!(canvasZoom > 0)) return
  const { nodes } = useGenerationCanvasStore.getState()
  const width = SCRIPT_ICON_SIZE.width * canvasZoom
  const height = SCRIPT_ICON_SIZE.height * canvasZoom
  // Keep the column beside the conversation clear even after the first reply
  // expands it. Prefer the open space directly above the hair clip.
  const side = x > stage.clientWidth / 2 ? 1 : -1
  const { viewport, raw } = measureGarden(host)
  const dx = (rect.left - viewport.left) / scale, dy = (rect.top - viewport.top) / scale
  const chat = host.querySelector('[data-pet-chat]')?.getBoundingClientRect()
  const candidates = [
    [x + side * 34, y - 166 - height], [x + side * (150 + width / 2), y - 70 - height],
    [x + side * 34, y + 142], [x + side * 34, y - 218 - height * 2],
    [x - side * 184, chat ? (chat.top - rect.top) / scale - 232 - height : y - 360 - height],
  ].map(([center, top]) => ({
    left: Math.max(22, Math.min(stage.clientWidth - width - 22, center - width / 2)),
    top: Math.max(78, Math.min(stage.clientHeight - height - 82, top)),
  }))
  // The generic inserter reserves a wide margin for floating toolbars. Use
  // this narrow column only after checking unpainted nodes in the same batch.
  const category = useWorkbenchStore.getState().activeCategoryId
  const clear = candidates.find(p =>
    (Math.abs(p.left + width / 2 - x) > width / 2 + 65 || p.top + height < y - 85 || p.top > y + 85) &&
    !raw.some(b => p.left + dx + width + 8 > b.left && p.left + dx - 8 < b.right &&
      p.top + dy + height + 8 > b.top && p.top + dy - 8 < b.bottom) &&
    !nodes.some(n => {
      if (category && category !== (n.categoryId || 'shots')) return false
      const l = n.position.x * canvasZoom + canvasOffset.x, t = n.position.y * canvasZoom + canvasOffset.y
      if (l > p.left + width + 12 || t > p.top + height + 12) return false
      const size = getGenerationNodeFootprintSize(n.kind, n.size, n)
      return p.left < l + size.width * canvasZoom + 12 && p.top < t + size.height * canvasZoom + 12
    }))
  const { left, top } = clear ?? candidates[0]
  return { basePosition: { x: (left - canvasOffset.x) / canvasZoom, y: (top - canvasOffset.y) / canvasZoom }, exactPosition: !!clear }
}

export async function placePetDocument({ file, url, projectId, canvasId, categoryId, host, actor }: Drop) {
  if (!isScriptCanvasFile(file) || !categoryAllowsCreation(categoryId, 'text')) return
  const target = currentImportTarget()
  const current = () => target.isCurrent() && host.isConnected && target.projectId === projectId &&
    useProjectCanvasStore.getState().activeCanvasId === canvasId && useWorkbenchStore.getState().activeCategoryId === categoryId
  if (!current()) return
  try {
    const title = scriptDocumentTitle(file.name, await readScriptFile(file))
    if (!current()) return
    const placement = besideActor(host, actor)
    if (!placement) return
    const previous = useGenerationCanvasStore.getState().nodes.find(node => isScriptDocumentNode(node) &&
      (!categoryId || node.categoryId === categoryId) && node.meta?.scriptUrl === url)
    const node = previous ?? addHostedScriptDocument({ fileName: file.name, url, title, contentType: file.type, sizeBytes: file.size },
      { ...placement, categoryId })
    return { projectId, canvasId, nodeId: node.id }
  } catch (error) {
    if (current()) toast(i18n.t('generationCommon.scriptDocument.iconFailed', {
      reason: error instanceof Error ? error.message : String(error),
    }), 'error')
  }
}
