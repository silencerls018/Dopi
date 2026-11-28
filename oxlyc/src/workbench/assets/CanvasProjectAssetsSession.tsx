import { useEffect } from 'react'
import { useProjectCanvasStore } from '../project/projectCanvasStore'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { useCanvasComposerPreference } from '../generationCanvas/store/canvasComposerPreference'
import { reconcileCanvasMagicReferences } from '../generationCanvas/nodes/automaticMagicReferences'
import { useCurrentVideoReferenceAssets } from './useDramaVideoReferences'

/** Keep the shared subscription alive for the editable canvas, across node
 * selection gaps. Isolate asset updates here so they do not rerender the canvas.
 * Leaving the canvas releases this consumer through the existing SWR lifecycle. */
export function CanvasProjectAssetsSession(): null {
  const { linkAssets, sceneLooks, loading, checkedProjectIds, directoryChecked } = useCurrentVideoReferenceAssets()
  const projectId = useProjectCanvasStore(state => state.projectId)
  const canvasId = useProjectCanvasStore(state => state.activeCanvasId)
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    const schedule = () => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        const project = useProjectCanvasStore.getState()
        if (project.projectId === projectId && project.activeCanvasId === canvasId && directoryChecked)
          reconcileCanvasMagicReferences(linkAssets, !loading && Boolean(checkedProjectIds?.includes(projectId)), directoryChecked, sceneLooks)
      }, 250)
    }
    schedule()
    const stopCanvas = useGenerationCanvasStore.subscribe(state => state.persistRevision, schedule)
    const stopProject = useProjectCanvasStore.subscribe(schedule)
    const stopPreference = useCanvasComposerPreference.subscribe((state, previous) => {
      if (state.automaticReferences !== previous.automaticReferences) schedule()
    })
    return () => { clearTimeout(timer); stopCanvas(); stopProject(); stopPreference() }
  }, [linkAssets, sceneLooks, loading, checkedProjectIds, directoryChecked, projectId, canvasId])
  return null
}
