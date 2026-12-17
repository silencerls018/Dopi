import { useEffect, useMemo } from 'react'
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
  const { cards, checked } = useDramaVideoReferences(projectId)
  useEffect(() => projectId ? watchCategoryRemovals(projectId, cards) : undefined, [projectId, cards])
  // Keep the last verification across a background loading → ready transition.
  const synchronize = useMemo(() => {
    const verified = new Map<string, Pick<GenerationCanvasSnapshot, 'nodes' | 'edges'>>()
    return () => synchronizeProjectCardReferences(projectId, cards, verified)
  }, [projectId, cards])
  useEffect(() => {
    if (!projectId || !checked || !cards.length) return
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
        synchronize()
        if (!placed && useGenerationCanvasStore.getState().isReady && useProjectCanvasStore.getState().projectId === projectId) {
          placed = true
          void syncClassifiedDramaAssets(projectId, cards, () => disposed).catch(error => {
            placed = false
            console.error('Failed to place published assets in canvas categories', error)
          })
        }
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
  }, [projectId, cards, checked, synchronize])
}
