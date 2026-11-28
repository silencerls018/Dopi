import type { VideoAudioSplitJob } from '../../../../electron/video/videoAudioSplitContract'
import { getActiveWorkbenchProjectId } from '../../project/workbenchProjectSession'
import { getActiveProjectCanvasIdentity } from '../../project/projectCanvasIdentity'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { createGenerationNode } from '../model/graphOps'
import { getGenerationNodeFootprintSize, getNodeSize } from '../model/generationNodeKinds'
import { resolveGroupInsertionDelta } from '../store/resolveInsertionPosition'
import { isShotNumberedNode, nextShotIndex } from '../model/shotNumbering'
import { computeMediaMetaPatch } from './nodeSizing'
import i18n from '../../../i18n'

/** restoreGraph supplies one atomic store write, one undo barrier and paired journal events. */
export function addVideoAudioSplitResult(job: VideoAudioSplitJob): 'added' | 'existing' | 'deferred' | 'source_missing' {
  if (job.state !== 'success' || !job.video?.url || !job.audio?.url
    || getActiveWorkbenchProjectId() !== job.projectId || getActiveProjectCanvasIdentity()?.id !== job.canvasId) return 'deferred'
  const store = useGenerationCanvasStore.getState()
  const ids = [`split-${job.requestId}-video`, `split-${job.requestId}-audio`]
  // Any surviving output proves this job was delivered. Do not resurrect an output the user deleted.
  if (store.nodes.some(node => ids.includes(node.id))) return 'existing'
  const source = store.nodes.find(node => node.id === job.sourceNodeId)
  if (!source) return 'source_missing'
  const footprint = getGenerationNodeFootprintSize(source.kind, source.size, source)
  const createdAt = Date.now()
  const nodes = (['video', 'audio'] as const).map((kind, index) => {
    const asset = job[kind]!
    const node = createGenerationNode({ id: ids[index], kind, title: `${source.title} · ${i18n.t(`generationCommon.videoSplit.${kind}`)}`,
      x: source.position.x + footprint.width + 32, y: source.position.y })
    const mediaPatch = kind === 'video' && asset.width && asset.height ? computeMediaMetaPatch({
      resultType: 'video', meta: {}, currentSize: getNodeSize(source), width: asset.width, height: asset.height, durationSeconds: asset.durationSeconds,
    }) : null
    if (kind === 'video') {
      const width = getNodeSize(source).width
      node.size = mediaPatch?.size || { width, height: getNodeSize(source).height }
      if (isShotNumberedNode({ ...node, categoryId: source.categoryId })) node.shotIndex = nextShotIndex(store.nodes)
    }
    return { ...node, categoryId: source.categoryId || 'shots', status: 'success' as const,
      meta: { ...mediaPatch?.meta, createdAt, splitJobId: job.requestId, sourceNodeId: source.id, sourceResultId: job.sourceResultId,
        durationSec: asset.durationSeconds, ...(kind === 'audio' ? { audioMime: asset.contentType } : { hasAudio: false,
          ...(asset.width && asset.height ? { ratio: `${asset.width}:${asset.height}` } : {}) }) },
      result: { id: ids[index], type: kind, url: asset.url, durationSeconds: asset.durationSeconds, createdAt,
        provenance: { timestamp: job.startedAt, params: { action: 'split-audio-video', sourceNodeId: source.id, sourceResultId: job.sourceResultId, audioTrackIndex: job.audioTrackIndex } } },
    }
  })
  nodes[1].position.y += getGenerationNodeFootprintSize(nodes[0].kind, nodes[0].size, nodes[0]).height + 32
  // A paired result must not overlap older media just to squeeze into the current viewport.
  const existing = store.nodes.filter(node => (node.categoryId || 'shots') === nodes[0].categoryId)
  const delta = resolveGroupInsertionDelta(nodes, existing)
  let placed = nodes.map(node => ({ ...node, position: { x: node.position.x + delta.x, y: node.position.y + delta.y } }))
  const collides = placed.some(node => {
    const size = getGenerationNodeFootprintSize(node.kind, node.size, node)
    return existing.some(other => {
      const otherSize = getGenerationNodeFootprintSize(other.kind, other.size, other)
      return node.position.x < other.position.x + otherSize.width && node.position.x + size.width > other.position.x
        && node.position.y < other.position.y + otherSize.height && node.position.y + size.height > other.position.y
    })
  })
  if (collides) {
    const right = Math.max(...existing.map(node => node.position.x + getGenerationNodeFootprintSize(node.kind, node.size, node).width)) + 48
    placed = nodes.map(node => ({ ...node, position: { x: right, y: node.position.y } }))
  }
  store.restoreGraph(placed, [])
  store.selectNodes(ids)
  return 'added'
}
