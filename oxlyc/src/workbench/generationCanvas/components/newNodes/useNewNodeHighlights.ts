import { useLayoutEffect, useMemo, useSyncExternalStore, type RefObject } from 'react'
import { newNodeIds, subscribeToNewNodes, trackNodeCreations } from '../../store/nodeCreationNotices'
import type { CanvasViewportSource } from '../canvasViewportCommitter'
import { createNewNodeVisibility } from './newNodeVisibility'

const empty: ReadonlySet<string> = new Set()

export function useNewNodeHighlights(
  projectId: string,
  canvasId: string,
  readOnly: boolean,
  ready: boolean,
  stage: RefObject<HTMLElement | null>,
  viewport: CanvasViewportSource,
) {
  useLayoutEffect(() => (readOnly ? undefined : trackNodeCreations()), [readOnly])
  const ids = useSyncExternalStore(
    subscribeToNewNodes,
    () => (readOnly ? empty : newNodeIds(projectId, canvasId)),
    () => empty,
  )
  const tracker = useMemo(() => createNewNodeVisibility(projectId, canvasId), [projectId, canvasId])
  useLayoutEffect(() => {
    if (!readOnly && ready && stage.current) return tracker.attach(stage.current, viewport)
  }, [tracker, stage, viewport, readOnly, ready])
  return { ids, register: tracker.register }
}
