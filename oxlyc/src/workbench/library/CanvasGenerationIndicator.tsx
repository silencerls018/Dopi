import { useTranslation } from 'react-i18next'
import { useGenerationQueueStore } from '../generationCanvas/runner/generationQueueStore'
import { useCanvasHasLiveRun } from '../generationCanvas/store/liveNodeRuns'

export function CanvasGenerationIndicator({ projectId, canvasId }: { projectId: string; canvasId: string }): React.JSX.Element | null {
  const { t } = useTranslation()
  const live = useCanvasHasLiveRun(projectId, canvasId)
  const queued = useGenerationQueueStore(state => state.entries.some(entry => {
    const owner = state.batches[entry.batchId]?.owner
    return entry.state === 'queued' && owner?.projectId === projectId && owner.canvasId === canvasId
  }))
  if (!live && !queued) return null

  const label = live ? t('generationCommon.lightweightNode.running') : t('generationCommon.lightweightNode.queued')
  return <span role="img" aria-label={label} title={label} data-canvas-generation-indicator
    className="size-2.5 shrink-0 rounded-full bg-gradient-to-br from-oxlyc-studio-accent to-oxlyc-media-accent motion-safe:animate-pulse" />
}
