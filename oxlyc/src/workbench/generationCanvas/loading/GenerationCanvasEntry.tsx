import React from 'react'
import { lazyWithChunkBoundary } from '../../../ui/chunkBoundary'
import { useProjectCanvasStore } from '../../project/projectCanvasStore'
import { CanvasLoadingBoundary } from './CanvasLoadingBoundary'
import { nextCanvasLoadingStyle, useCanvasOpeningStore } from './canvasOpeningStore'

const loadCanvas = () => import('../components/GenerationCanvas')
const GenerationCanvas = lazyWithChunkBoundary('生成画布', loadCanvas)

function CanvasEntrySession(): React.JSX.Element {
  const { reading, style, projectId, deferProgress } = useCanvasOpeningStore()
  const canvasId = useProjectCanvasStore(state => state.activeCanvasId)
  const [styleIndex] = React.useState(() => reading || projectId === useProjectCanvasStore.getState().projectId ? style : nextCanvasLoadingStyle())
  React.useEffect(() => {
    // Let the module loader share the in-flight import with React.lazy. Only mount
    // after project replay. The normal boundary owns retries if preloading fails.
    if (reading) void loadCanvas().catch(() => {})
  }, [reading])
  return (
    <CanvasLoadingBoundary styleIndex={styleIndex} reading={reading} deferProgress={deferProgress} canvasId={canvasId}>
      {!reading && <React.Suspense fallback={null}><GenerationCanvas key={canvasId} /></React.Suspense>}
    </CanvasLoadingBoundary>
  )
}

export default function GenerationCanvasEntry(): React.JSX.Element {
  const projectId = useProjectCanvasStore(state => state.projectId)
  const { request, reading, projectId: openingProjectId } = useCanvasOpeningStore()
  // The loading screen belongs to the project read. Only canvas-local UI (camera,
  // gestures, selection) remounts when switching between in-memory scenes.
  return <CanvasEntrySession key={`${request}:${reading ? openingProjectId : projectId}`} />
}
