import { useMemo } from 'react'
import { useShallow } from 'zustand/react/shallow'
import type { CanvasEpisode } from '../../../project/canvasEpisodes'
import { useGenerationCanvasStore } from '../../store/generationCanvasStore'
import { useLiveRuns } from '../../store/liveNodeRuns'
import { useGenerationQueueStore } from '../../runner/generationQueueStore'
import { combineGeneration, projectActivity, sceneGeneration, type GenerationSummary } from './sceneGeneration'

/** One subscription per source for the whole dock, including off-page scenes. */
export function useSceneGeneration(projectId: string, activeId: string, groups: CanvasEpisode[]) {
  const live = useLiveRuns()
  const queue = useGenerationQueueStore()
  const work = useMemo(() => projectActivity(projectId, live, queue), [projectId, live, queue])
  const current = useGenerationCanvasStore(useShallow(state =>
    state.isReady ? sceneGeneration(state.nodes, work.get(activeId)) : undefined))
  return useMemo(() => {
    const scenes = new Map<string, GenerationSummary>()
    const episodes = new Map<string, GenerationSummary>()
    for (const group of groups) {
      const summaries = group.scenes.map(canvas => {
        const value = canvas.id === activeId && current
          ? current : sceneGeneration(canvas.snapshot?.nodes ?? [], work.get(canvas.id))
        scenes.set(canvas.id, value)
        return value
      })
      episodes.set(group.key, combineGeneration(summaries))
    }
    return { scenes, episodes }
  }, [groups, work, current, activeId])
}
