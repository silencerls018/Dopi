import { useEffect } from 'react'
import { getDesktopBridge } from '../../desktop/bridge'
import { imageCopyMap } from '../../../electron/shared/drama/imageReferenceCopies'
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
    let revision = 0
    const schedule = () => {
      const ticket = ++revision
      clearTimeout(timer)
      timer = setTimeout(async () => {
        const project = useProjectCanvasStore.getState()
        if (project.projectId !== projectId || project.activeCanvasId !== canvasId) return
        const ready = !loading && Boolean(checkedProjectIds?.includes(projectId))
        const urls = reconcileCanvasMagicReferences(linkAssets, ready, directoryChecked, sceneLooks)
        if (ticket !== revision || urls.size < 2) return
        // Compare only actual name collisions. A change of project, canvas or draft supersedes the result.
        const copies = await imageCopyMap(projectId, [...urls], getDesktopBridge()?.assets?.identicalProjectImages)
        if (ticket === revision && copies.size)
          reconcileCanvasMagicReferences(linkAssets, ready, directoryChecked, sceneLooks, copies)
      }, 250)
    }
    schedule()
    const stopCanvas = useGenerationCanvasStore.subscribe(state => state.persistRevision, schedule)
    const stopProject = useProjectCanvasStore.subscribe(schedule)
    const stopPreference = useCanvasComposerPreference.subscribe((state, previous) => {
      if (state.automaticReferences !== previous.automaticReferences) schedule()
    })
    return () => { revision++; clearTimeout(timer); stopCanvas(); stopProject(); stopPreference() }
  }, [linkAssets, sceneLooks, loading, checkedProjectIds, directoryChecked, projectId, canvasId])
  return null
}
