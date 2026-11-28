import React from 'react'
import { lazyWithChunkBoundary } from '../../../ui/chunkBoundary'
import { useProjectCanvasStore } from '../../project/projectCanvasStore'
import { CanvasLoadingBoundary } from './CanvasLoadingBoundary'
import { nextCanvasLoadingStyle, useCanvasOpeningStore } from './canvasOpeningStore'

const GenerationCanvas = lazyWithChunkBoundary('生成画布', () => import('../components/GenerationCanvas'))

function CanvasEntrySession(): JSX.Element | null {
  const { reading, style, projectId } = useCanvasOpeningStore()
  const [styleIndex] = React.useState(() => reading || projectId === useProjectCanvasStore.getState().projectId ? style : nextCanvasLoadingStyle())
  return (
    <CanvasLoadingBoundary styleIndex={styleIndex} reading={reading}>
      {!reading && <React.Suspense fallback={null}><GenerationCanvas /></React.Suspense>}
    </CanvasLoadingBoundary>
  )
}

export default function GenerationCanvasEntry(): JSX.Element {
  const identity = useProjectCanvasStore(state => `${state.projectId}:${state.activeCanvasId}`)
  const projectId = useProjectCanvasStore(state => state.projectId)
  const openingProjectId = useCanvasOpeningStore(state => state.projectId)
  const request = useCanvasOpeningStore(state => state.request)
  const reading = useCanvasOpeningStore(state => state.reading)
  const previous = React.useRef({ identity, projectId, request, reading })
  const [sessionKey, setSessionKey] = React.useState(`${identity}:${request}`)
  React.useLayoutEffect(() => {
    const last = previous.current
    if (request !== last.request) setSessionKey(`opening:${request}`)
    else if (identity !== last.identity && !reading && !last.reading && !(projectId !== last.projectId && projectId === openingProjectId)) setSessionKey(`${identity}:${request}`)
    // Hydration changes project/canvas identity. Keep its loader mounted through that handoff.
    previous.current = { identity, projectId, request, reading }
  }, [identity, projectId, openingProjectId, request, reading])
  return <CanvasEntrySession key={sessionKey} />
}
