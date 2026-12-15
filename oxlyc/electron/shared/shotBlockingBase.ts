import { assertBlockingContinuitySource, assertShotBlockingDraft } from './shotBlockingDraft'
import type { GenerationNodeResult } from './generationResult'

type Node = {
  id: string
  kind: string
  meta?: Record<string, unknown>
  result?: unknown
  history?: unknown
  references?: string[]
  status?: string
}

export function assertAdoptedShotHistory(source: Node, proof: GenerationNodeResult) {
  const matches = Array.isArray(source.history) ? source.history.filter(item => item?.id === proof.id) : []
  const entry = matches[0]
  if (matches.length !== 1 || entry.type !== 'image' || entry.url !== proof.url || entry.taskId !== proof.taskId ||
      entry.model !== proof.model || entry.provenance?.provider !== proof.provenance?.provider ||
      entry.provenance?.modelKey !== proof.provenance?.modelKey)
    throw new Error('原镜历史与已采用的正式交付不符，请重新核对底图。')
}

/** The selected file stays usable when the previous shot is edited or gains a new current result. */
export function shotBlockingBase(nodes: readonly Node[], target: Node, canvasId?: string, references = target.references, verifiedResult?: GenerationNodeResult) {
  if (target.meta?.shotBlockingPending) throw new Error('本镜正在等待前镜的站位图，请先生成并关联前镜。')
  const baseId = target.meta?.blockingBaseImageNodeId
  const adopted = target.meta?.blockingBaseAdoptedDeliveryId
  if (adopted !== undefined && (!verifiedResult || verifiedResult.id !== adopted + '-1' ||
      target.meta?.blockingBaseResultId !== verifiedResult.id || typeof baseId !== 'string'))
    throw new Error('指定的历史底图缺少匹配的正式采用回执，请重新核对底图。')
  const videoId = target.meta?.blockingForVideoNodeId
  if (typeof videoId !== 'string' || target.meta?.sceneDraftKey !== 'shot-blocking:' + videoId) return
  const urls = [...new Set((references ?? []).filter(url => typeof url === 'string' && url.trim()))]
  if (baseId === undefined && !urls.length) return
  if (!urls.length) throw new Error('站位图缺少底图，请在参考图槽中选择图片。')
  const source = nodes.find(node => node.id === baseId)
  const sourceVideoId = source?.meta?.blockingForVideoNodeId
  if (source && (typeof sourceVideoId !== 'string' || source.id === target.id || sourceVideoId === videoId))
    throw new Error('图生图底图必须明确绑定同场另一镜的正式站位图。')
  if (source && typeof sourceVideoId === 'string') {
    assertShotBlockingDraft(nodes, target.id, videoId)
    assertShotBlockingDraft(nodes, source.id, sourceVideoId)
    assertBlockingContinuitySource(nodes, videoId, sourceVideoId, canvasId)
  }
  if (adopted !== undefined) {
    if (!source) throw new Error('采用的站位图来源不存在，请重新选择底图。')
    assertAdoptedShotHistory(source, verifiedResult!)
    if (urls[0] === verifiedResult!.url) return { imageId: source.id, resultId: verifiedResult!.id, url: urls[0], urls }
  }
  const versions = [source?.result, ...(Array.isArray(source?.history) ? source.history : [])]
  const result = versions.find(item => item?.type === 'image' && item.url === urls[0])
  return { imageId: source?.id, resultId: typeof result?.id === 'string' ? result.id : undefined, url: urls[0], urls }
}
