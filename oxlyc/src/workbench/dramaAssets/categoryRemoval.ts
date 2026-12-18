import type { DramaVideoAsset } from '../../../electron/shared/drama/videoAssetDirectory'
import { toast } from '../../ui/toast'
import i18n from '../../i18n'
import { categoryForAsset, isAssetCategory } from '../assets/categorySource'
import { emitCanvasGesture } from '../generationCanvas/events/canvasEventEmitter'
import { registerLinkedAssetRemoval } from '../generationCanvas/events/linkedAssetRemoval'
import { isCurrentProjectChange } from '../generationCanvas/events/canvasUndoJournal'
import type { GenerationCanvasSnapshot } from '../generationCanvas/model/generationCanvasTypes'
import { unlinkDeletedAsset } from '../generationCanvas/model/unlinkDeletedAsset'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { useProjectCanvasStore } from '../project/projectCanvasStore'
import { categoryCardOwner, sameImage } from './classifiedDramaAssets'
import { demoteDramaAsset } from './demoteDramaAsset'
import { getLibrarySession, type LibraryDocument } from './librarySession'
import type { DramaImageRef } from './persistence'

type Target = { assetId: string; nodeId: string; finalUrl: string; urls: string[] }
type PriorChoice = { selected: DramaImageRef; provisional?: DramaImageRef }

function restoreFinal(doc: LibraryDocument, id: string, prior?: PriorChoice) {
  const record = doc.generation[id]
  if (!prior || !record?.finalDemoted || record.selected || record.provisional ||
    !doc.library.assets.some(item => item.id === id && !item.archived)) return doc
  const available = (image?: DramaImageRef) => image && record.history?.find(row =>
    row.projectId === image.projectId && sameImage(row.url, image.url))
  const selected = available(prior.selected)
  // The file may have been deliberately removed from the material library after the canvas edit.
  if (!selected) return doc
  const status = record.status === 'review' || record.status === 'idle' ? 'ready' as const : record.status
  return { ...doc, generation: { ...doc.generation, [id]: { ...record, selected, status,
    provisional: available(prior.provisional), finalDemoted: undefined } } }
}

function targetsForRemoval(projectId: string, cards: readonly DramaVideoAsset[], snapshot: GenerationCanvasSnapshot, ids: readonly string[]) {
  const project = useProjectCanvasStore.getState()
  if (project.projectId !== projectId) return []
  const links = project.canvases.find(canvas => canvas.id === project.activeCanvasId)?.dramaCategoryLinks
  if (!links?.length) return []
  const deleted = new Set(ids)
  const published = new Set(cards.map(card => card.id))
  return links.flatMap((link): Target[] => {
    if (!deleted.has(link.nodeId)) return []
    const node = snapshot.nodes.find(item => item.id === link.nodeId)
    const url = node?.result?.url
    if (!node || !isAssetCategory(node.categoryId) || !url || node.result?.type !== 'image') return []
    const owner = categoryCardOwner(node, published)
    if (owner && owner !== link.assetId) return []
    const card = cards.find(item => item.id === link.assetId)
    if (card && (card.sourceAssetId || node.categoryId !== categoryForAsset[card.category] || !card.finalImageUrl)) return []
    const finalUrl = card?.finalImageUrl || link.verifiedCopy?.finalUrl || url
    if (!sameImage(finalUrl, url) && !(link.verifiedCopy?.nodeUrl === url && link.verifiedCopy.finalUrl === finalUrl)) return []
    return [{ assetId: link.assetId, nodeId: node.id, finalUrl, urls: [...new Set([url, finalUrl])] }]
  })
}

/** Delete a linked category original as one undoable canvas action. Copies, moves and scene switches are independent. */
export function watchCategoryRemovals(projectId: string, cards: readonly DramaVideoAsset[]) {
  return registerLinkedAssetRemoval((before, ids) => {
    const targets = targetsForRemoval(projectId, cards, before, ids)
    if (!targets.length) return
    const project = useProjectCanvasStore.getState()
    const homeId = project.activeCanvasId
    const unlink = (snapshot: GenerationCanvasSnapshot, canvasId: string) => targets.reduce((graph, item) =>
      unlinkDeletedAsset(graph, { projectId, canvasId, assetId: item.assetId, urls: item.urls,
        sourceNodeId: canvasId === homeId ? item.nodeId : undefined }), snapshot)
    const others = new Map<string, { before: GenerationCanvasSnapshot; after: GenerationCanvasSnapshot }>()
    for (const canvas of project.canvases) {
      if (canvas.id === homeId) continue
      const after = unlink(canvas.snapshot, canvas.id)
      if (after !== canvas.snapshot) others.set(canvas.id, { before: canvas.snapshot, after })
    }
    const previous = new Map<string, PriorChoice>()
    const session = getLibrarySession(projectId)
    let step = 0
    let rollingBack = false
    function navigate(undo: boolean) {
      const live = useProjectCanvasStore.getState()
      if (live.projectId !== projectId || live.activeCanvasId !== homeId) return
      const document = session.snapshot().document
      const retired = new Set(document?.library.assets.filter(asset => asset.userDeleted).map(asset => asset.id))
      if (targets.every(item => retired.has(item.assetId))) return
      const ticket = ++step
      if (others.size) {
        // A confirmed material deletion can happen between the category edit and Undo.
        // The canvas journal protects the active scene. Protect the other scenes here too.
        const removed = undo ? targets.filter(item => {
          if (retired.has(item.assetId)) return true
          const prior = previous.get(item.assetId)
          if (!prior) return false
          const record = session.snapshot().document?.generation[item.assetId]
          return ![record?.selected, record?.provisional, ...(record?.history ?? [])].some(image =>
            image && sameImage(image.url, prior.selected.url))
        }) : []
        const canvases = live.canvases.map(canvas => {
          const change = others.get(canvas.id)
          if (!change || canvas.snapshot !== (undo ? change.after : change.before)) return canvas
          const restored = removed.reduce((graph, item) => unlinkDeletedAsset(graph, { projectId, canvasId: canvas.id,
            assetId: item.assetId, urls: retired.has(item.assetId) ? [] : item.urls }), change.before)
          if (undo) change.before = restored
          return { ...canvas, updatedAt: Date.now(), snapshot: undo ? restored : change.after }
        })
        useProjectCanvasStore.setState({ canvases })
      }
      if (rollingBack) return
      if (session.snapshot().loading) void session.load('publication')
      let demoted = false
      void session.update(current => {
        if (!current) throw Error('全剧资产库不可用')
        let doc = current
        for (const { assetId, finalUrl } of targets) {
          if (!doc.library.assets.some(asset => asset.id === assetId && !asset.archived && !asset.userDeleted)) continue
          if (undo) {
            doc = restoreFinal(doc, assetId, previous.get(assetId))
            continue
          }
          const record = doc.generation[assetId]
          const next = demoteDramaAsset(doc, projectId, assetId, finalUrl)
          if (next !== doc && record?.selected) {
            previous.set(assetId, { selected: record.selected, provisional: record.provisional })
            demoted = true
          }
          doc = next
        }
        return doc
      }).then(() => {
        if (demoted && ticket === step && useProjectCanvasStore.getState().projectId === projectId)
          toast(i18n.t('assetLibrary.finalReturnedToCandidates'), 'info')
      }).catch(error => {
        if (ticket !== step) return
        const owner = useProjectCanvasStore.getState()
        if (owner.projectId !== projectId || owner.activeCanvasId !== homeId) return
        if (!undo && isCurrentProjectChange(navigate)) {
          rollingBack = true
          try { useGenerationCanvasStore.getState().undo() } finally { rollingBack = false }
        }
        toast(i18n.t('assetLibrary.demoteFailed') + (error instanceof Error ? ' ' + error.message : ''), 'error')
      })
    }
    return {
      navigate,
      unlink: () => {
        const after = unlink(before, homeId)
        if (after === before) return
        useGenerationCanvasStore.setState({ nodes: after.nodes, edges: after.edges, groups: after.groups })
        emitCanvasGesture([{ type: 'canvas.snapshot.restored', payload: { snapshot: after } }])
      },
    }
  })
}
