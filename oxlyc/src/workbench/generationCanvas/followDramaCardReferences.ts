import { useEffect, useMemo, useRef } from 'react'
import { removeLibraryCanvasAssets } from '../dramaAssets/removeLibraryCanvasAssets'
import { syncDramaCardReferences } from '../../../electron/shared/drama/followCardReferences'
import type { DramaVideoAsset } from '../../../electron/shared/drama/videoAssetDirectory'
import { useDramaVideoReferences } from '../assets/useDramaVideoReferences'
import { syncClassifiedDramaAssets } from '../dramaAssets/classifiedDramaAssets'
import { watchCategoryRemovals } from '../dramaAssets/categoryRemoval'
import { useProjectCanvasStore } from '../project/projectCanvasStore'
import { isWorkbenchProjectPersistenceReady } from '../project/workbenchProjectSession'
import { useGenerationCanvasStore } from './store/generationCanvasStore'
import type { GenerationCanvasSnapshot } from './model/generationCanvasTypes'

/** One project change includes the live editor and every persisted scene without switching canvases. */
export function synchronizeProjectCardReferences(
  projectId: string,
  cards: readonly DramaVideoAsset[],
  checked?: Map<string, Pick<GenerationCanvasSnapshot, 'nodes' | 'edges'>>,
) {
  const project = useProjectCanvasStore.getState(),
    editor = useGenerationCanvasStore.getState()
  if (project.projectId !== projectId || !project.canvases.length || !editor.isReady) return
  const field =
    typeof document === 'undefined' ? null : document.activeElement?.closest('textarea,[contenteditable="true"]')
  const nodeId =
    field?.closest('[data-node-id]')?.getAttribute('data-node-id') ??
    field?.closest('[data-expanded-prompt-node-id]')?.getAttribute('data-expanded-prompt-node-id')
  let changed = false
  const canvases = project.canvases.map((canvas) => {
    const visible = canvas.id === project.activeCanvasId
    const before = visible ? editor.readDocumentSnapshot() : canvas.snapshot
    const prior = checked?.get(canvas.id)
    if (prior?.nodes === before.nodes && prior.edges === before.edges) return canvas
    const editingId = visible && nodeId ? nodeId : undefined
    const after = syncDramaCardReferences(projectId, canvas.id, before, cards, editingId)
    if (editingId) checked?.delete(canvas.id)
    else checked?.set(canvas.id, { nodes: after.nodes, edges: after.edges })
    if (before === after) return canvas
    if (visible) useGenerationCanvasStore.setState({ nodes: after.nodes, edges: after.edges })
    changed = true
    return { ...canvas, updatedAt: Date.now(), snapshot: after }
  })
  if (checked?.size) {
    const live = new Set(canvases.map(canvas => canvas.id))
    for (const id of checked.keys()) if (!live.has(id)) checked.delete(id)
  }
  if (changed) {
    useProjectCanvasStore.setState({ canvases })
    editor.commitPersistedChange()
  }
}

export function useFollowDramaCardReferences(projectId: string) {
  const { cards, checked, removed } = useDramaVideoReferences(projectId)
  const recovered = useRef<{ projectId: string; ids: Set<string> } | undefined>(undefined)
  const published = useRef<{ projectId: string; ids: Set<string> } | undefined>(undefined)
  useEffect(() => projectId ? watchCategoryRemovals(projectId, cards) : undefined, [projectId, cards])
  // Keep the last verification across a background loading → ready transition.
  const synchronize = useMemo(() => {
    const verified = new Map<string, Pick<GenerationCanvasSnapshot, 'nodes' | 'edges'>>()
    return () => synchronizeProjectCardReferences(projectId, cards, verified)
  }, [projectId, cards])
  useEffect(() => {
    if (published.current?.projectId !== projectId) published.current = undefined
    if (!projectId || !checked) return
    if (!cards.length && !removed.length) {
      published.current ??= { projectId, ids: new Set() }
      return
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    let disposed = false
    let placed = false
    const schedule = () => {
      if (timer !== undefined) return
      timer = setTimeout(() => {
        timer = undefined
        if (!isWorkbenchProjectPersistenceReady(projectId)) {
          schedule()
          return
        }
        if (!placed && useGenerationCanvasStore.getState().isReady && useProjectCanvasStore.getState().projectId === projectId) {
          placed = true
          // Recover if the library write completed but the canvas was closed before its next save.
          const previous = recovered.current?.projectId === projectId ? recovered.current.ids : undefined
          const ids = new Set(removed.map(item => item.id))
          const missing = [...ids].filter(id => !previous?.has(id))
          if (missing.length) removeLibraryCanvasAssets(projectId, missing, true)
          recovered.current = { projectId, ids }
          // Initial placement can repair an old project. Only later publications
          // qualify for a creation notice, including the first after an empty library.
          void syncClassifiedDramaAssets(projectId, cards, () => disposed, published.current?.ids).then(() => {
            if (disposed) return
            const known = published.current ??= { projectId, ids: new Set<string>() }
            for (const card of cards) if (card.fromBreakdown && !card.sourceAssetId) known.ids.add(card.id)
          }).catch(error => {
            placed = false
            console.error('Failed to place published assets in canvas categories', error)
          })
        }
        synchronize()
      }, 150)
    }
    schedule()
    const offProject = useProjectCanvasStore.subscribe(schedule)
    const offGraph = useGenerationCanvasStore.subscribe((state) => state.persistRevision, schedule)
    window.addEventListener('focusout', schedule)
    return () => {
      disposed = true
      clearTimeout(timer)
      window.removeEventListener('focusout', schedule)
      offProject()
      offGraph()
    }
  }, [projectId, cards, removed, checked, synchronize])
}
