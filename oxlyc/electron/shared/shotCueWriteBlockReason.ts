import type { ShotBlockingCue } from './shotBlockingDraft'
import type { ShotBlockingEndpoints } from './shotBlockingLinks'

type ShotWriteState = { locked?: unknown; status?: string }

export function shotCueWriteBlockReason(node: ShotWriteState) {
  if (node.locked) return 'node_locked'
  if (node.status === 'queued' || node.status === 'running' || node.status === 'recoverable') return 'generation_pending'
}

type ShotNode = ShotWriteState & { id: string; kind: string; title: string; prompt?: string; meta?: Record<string, unknown> }
type BlockReason = NonNullable<ReturnType<typeof shotCueWriteBlockReason>>

export function deferredShotVideoIntent(video: ShotNode, previous: unknown, cue: ShotBlockingCue, referenceMentions: boolean, endpoints?: ShotBlockingEndpoints, preserveVideoPrompt = false) {
  const old = previous && typeof previous === 'object' ? previous as Record<string, unknown> : {}
  const baseCueLine = 'baseCueLine' in old ? old.baseCueLine : video.meta?.shotBlockingCueLine ?? null
  const baseCuePresent = 'baseCuePresent' in old ? old.baseCuePresent : typeof baseCueLine === 'string' && video.prompt?.split(/\r?\n/u).includes(baseCueLine) === true
  const intent = { ...old, cue: preserveVideoPrompt && old.cue ? old.cue : cue, baseCueLine, baseCuePresent,
    ...(endpoints && { endpoints, baseEndpoints: 'baseEndpoints' in old ? old.baseEndpoints : video.meta?.shotBlockingEndpoints ?? null }),
    ...(referenceMentions && { referenceMentions: true }),
    ...(preserveVideoPrompt && !old.cue && { preserveVideoPrompt: true }) }
  if (!preserveVideoPrompt) delete intent.preserveVideoPrompt
  return intent
}

export function deferredShotVideoReceipt(video: ShotNode, imageNodeId: string, reason: BlockReason) {
  const wait = reason === 'node_locked' ? '解锁后' : '生成任务结束后'
  return { videoId: video.id, imageNodeId, reason, nodeStatus: video.status || 'idle',
    message: `镜头「${video.title}」的站位图草稿已放置，可继续出图。视频${wait}再同步站位信息。` }
}

export function shotWriteBlockedReceipt(node: ShotWriteState & { id: string; kind: string; title: string }, canvasId: string, scene: string, videoId = node.id) {
  const reason = shotCueWriteBlockReason(node)
  if (!reason) return
  const condition = reason === 'node_locked' ? '已锁定，需解锁后再更新站位'
    : node.status === 'recoverable' ? '有待恢复的生成任务，需处理该任务后再更新站位' : '正在排队或生成，需等待任务结束再更新站位'
  const label = node.kind === 'image' ? '站位图' : '镜头'
  return { status: 'blocked' as const, reason, nodeId: node.id, nodeStatus: node.status || 'idle', videoId,
    scene, canvasId, changed: false, placed: [],
    message: `${label}「${node.title}」${condition}。本批未写入，请跳过该镜头，继续处理其余镜头。` }
}
