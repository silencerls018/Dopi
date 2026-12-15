import { isBoundShotBlockingImage } from '../shared/shotBlockingLinks'
import { shotPlacementOrigin } from '../shared/shotBlockingOrigin'
import { stagedShotBlockingPlan } from '../shared/shotBlockingChatPlan'
import type { CanvasNode, CanvasSnapshot } from './canvasGraph'
import type { SpendConfirmInfo } from './gateway'

type ShotSpend = NonNullable<SpendConfirmInfo['shotBlocking']>

/** Describe the actual request after resolving the selected file, including a pinned historical file. */
export function describeShotSpend(nodes: readonly CanvasNode[], videoId: string, modelLabel: string, base?: {imageId?:string}): ShotSpend {
  const title = nodes.find(node => node.id === videoId)?.title || videoId
  const scenePlan = stagedShotBlockingPlan(nodes,new Set([videoId]))
  if (!base) return {mode:'initial', videoTitle:title, modelLabel,scenePlan}
  const image = nodes.find(node => node.id === base.imageId)
  const sourceVideo = image && nodes.find(node => node.id === image.meta?.blockingForVideoNodeId)
  return {mode:'edit', videoTitle:title, modelLabel,scenePlan,
    sourceTitle:sourceVideo?.title || image?.title || '参考槽中的图片', sourceImageId:image?.id}
}

/** Older, unclassified drafts may be resumed as long as there is only one plausible independent first image. */
export function assertAssistantShotSpend(snapshot: CanvasSnapshot, info: SpendConfirmInfo) {
  const shot = info.shotBlocking
  if (!shot) return
  const image = snapshot.nodes.find(node => node.id === info.nodeId)
  if (!image || !isBoundShotBlockingImage(image)) throw new Error('站位图与镜头的绑定已变化，请重读图片节点。')
  const meta = image.meta!
  const vendor = meta.modelVendor ?? meta.vendor
  if ((meta.modelKey && meta.modelKey !== info.modelKey) || (vendor && vendor !== info.vendor))
    throw new Error('实际提交模型与站位草稿不同。请按图片节点选定的模型提交；用户更换模型时请先同步草稿与提醒。')
  if (meta.shotBlockingReuse || meta.shotBlockingPending) throw new Error('请先兑现本镜的前图依赖，再提交站位图。')
  if (meta.blockingBaseImageNodeId && (shot.mode !== 'edit' || shot.sourceImageId !== meta.blockingBaseImageNodeId))
    throw new Error('本镜指定的前镜图片未作为实际底图，请重新关联已交付的图片。')
  if (shot.mode === 'initial') shotPlacementOrigin(snapshot.nodes,String(meta.blockingForVideoNodeId))
}
