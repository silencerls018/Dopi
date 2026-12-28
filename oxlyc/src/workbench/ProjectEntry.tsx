import React from 'react'
import { CANVAS_EDITION } from '../canvasEdition'
import { ChunkErrorBoundary } from '../ui/ChunkErrorBoundary'
import { deferredView } from '../ui/deferredView'
import { CanvasLoadingScreen } from './generationCanvas/loading/CanvasLoadingScreen'
import { useCanvasOpeningStore } from './generationCanvas/loading/canvasOpeningStore'
import type ProjectWorkbench from './ProjectWorkbench'
import { useWorkbenchStore } from './workbenchStore'

const workbench = deferredView(async () => (await import('./ProjectWorkbench')).default)
type Props = React.ComponentProps<typeof ProjectWorkbench>

// Start the shell and first canvas alongside the project read. A failed speculative
// import is handled by the corresponding view's retry and error boundary on mount.
export function prepareProjectEntry() {
  void workbench.prepare().catch(() => {})
  if (CANVAS_EDITION || useWorkbenchStore.getState().workspaceMode === 'generation') {
    void import('./generationCanvas/components/GenerationCanvas').catch(() => {})
  }
}

function OpeningProject() {
  const style = useCanvasOpeningStore(state => state.style)
  return <CanvasLoadingScreen styleIndex={style} phase="reading" progress={0} />
}

function ProjectView(props: Props) {
  const { view: Workbench, error } = workbench.useView()
  if (error) throw error
  return Workbench ? <Workbench {...props} /> : <OpeningProject />
}

export function ProjectEntry(props: Props) {
  return (
    <ChunkErrorBoundary label="i18n:studio.workbench">
      <React.Suspense fallback={<OpeningProject />}>
        <ProjectView {...props} />
      </React.Suspense>
    </ChunkErrorBoundary>
  )
}
