import type { VideoAudioSplitJob } from '../../../../electron/video/videoAudioSplitContract'
import { getActiveWorkbenchProjectId } from '../../project/workbenchProjectSession'
import { getActiveProjectCanvasIdentity } from '../../project/projectCanvasIdentity'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { createGenerationNode } from '../model/graphOps'
import { getGenerationNodeFootprintSize } from '../model/generationNodeKinds'
import { resolveInsertionPosition } from '../store/resolveInsertionPosition'
import { getInsertionViewport } from '../store/insertionViewport'
import i18n from '../../../i18n'
import { audioSteps } from '../../../../electron/shared/audioCleanup'

export function addVideoAudioSplitResult(job: VideoAudioSplitJob): 'added' | 'existing' | 'deferred' | 'source_missing' {
  if (job.state !== 'success' || !job.audio?.url
    || getActiveWorkbenchProjectId() !== job.projectId || getActiveProjectCanvasIdentity()?.id !== job.canvasId) return 'deferred'
  const store = useGenerationCanvasStore.getState()
  const id = `split-${job.requestId}-audio`
  // Older versions delivered two nodes. A surviving muted video also proves the receipt was delivered.
  if (store.nodes.some(node => node.id === id || node.id === `split-${job.requestId}-video`)) return 'existing'
  const source = store.nodes.find(node => node.id === job.sourceNodeId)
  if (!source || (job.cleanup && (source.result?.id !== job.sourceResultId || source.result.url !== job.sourceUrl))) return 'source_missing'
  const footprint = getGenerationNodeFootprintSize(source.kind, source.size, source)
  const createdAt = Date.now()
  const asset = job.audio
  const label = job.cleanup ? i18n.t(`assetLibrary.cleanup.${job.cleanup.action}`) : i18n.t('generationCommon.videoSplit.audio')
  const previous = job.cleanup?.previous.length ? source.result?.provenance?.params : undefined
  const node = createGenerationNode({ id, kind: 'audio', title: `${source.title} · ${label}`,
    x: source.position.x + footprint.width + 32, y: source.position.y })
  node.categoryId = source.categoryId || 'shots'
  node.status = 'success'
  node.meta = { createdAt, splitJobId: job.requestId, sourceNodeId: source.id, sourceResultId: job.sourceResultId,
    durationSec: asset.durationSeconds, audioMime: asset.contentType }
  node.result = { id, type: 'audio', url: asset.url, durationSeconds: asset.durationSeconds, createdAt,
    provenance: { timestamp: job.startedAt, params: { sourceNodeId: source.id, sourceResultId: job.sourceResultId,
      ...(job.cleanup ? { action: 'audio-cleanup', audioSteps: [...job.cleanup.previous, ...audioSteps(job.cleanup.action)],
        audioRootId: previous?.audioRootId ?? source.id, audioRootResultId: previous?.audioRootResultId ?? job.sourceResultId }
        : { action: 'split-audio-video', audioTrackIndex: job.audioTrackIndex }) } } }

  const existing = store.nodes.filter(other => (other.categoryId || 'shots') === node.categoryId)
  const size = getGenerationNodeFootprintSize(node.kind, node.size, node)
  const collides = (position: typeof node.position) => existing.some(other => {
    const otherSize = getGenerationNodeFootprintSize(other.kind, other.size, other)
    return position.x < other.position.x + otherSize.width && position.x + size.width > other.position.x
      && position.y < other.position.y + otherSize.height && position.y + size.height > other.position.y
  })
  // Prefer a visible slot, but never cover other media if the viewport is full.
  const viewport = getInsertionViewport(node.categoryId)
  let position = resolveInsertionPosition(node.kind, node.position, existing, { node, viewport })
  if (viewport && collides(position)) position = resolveInsertionPosition(node.kind, node.position, existing, { node })
  if (collides(position)) {
    const right = Math.max(...existing.map(other => other.position.x + getGenerationNodeFootprintSize(other.kind, other.size, other).width)) + 48
    position = { x: right, y: node.position.y }
  }
  node.position = position
  store.restoreGraph([node], [])
  store.selectNodes([id])
  return 'added'
}
