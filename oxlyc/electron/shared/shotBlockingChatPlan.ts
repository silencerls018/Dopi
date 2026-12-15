import { asciiControls } from './textCharacters'
import { isBoundShotBlockingImage } from './shotBlockingLinks'

export type ShotBlockingPlanRow = {
  imageId: string
  videoTitle: string
  mode: 'initial' | 'edit' | 'reuse'
  state: 'planned' | 'waiting' | 'available' | 'authorized'
  sourceTitle?: string
  vendor?: string
  vendorLabel?: string
  modelKey?: string
  modelLabel?: string
}

export type ShotBlockingChatPlan = {
  canvasId: string
  scene?: string
  rows: ShotBlockingPlanRow[]
  savedEditModel?: {vendor:string;vendorLabel?:string;modelKey:string;modelLabel?:string;unavailable?:true}
}

const string = (value:unknown) => typeof value === 'string' && value.trim() ? value.trim() : undefined
const record = (value:unknown):Record<string,unknown> => value && typeof value === 'object' ? value as Record<string,unknown> : {}
type PlanNode = { id:string; kind:string; title?:string; references?:readonly string[]; result?:unknown; meta?:Record<string,unknown> }

/** Describe the saved, scene-local image cards. Model prose and draft arguments are never used as receipts. */
export function stagedShotBlockingPlan(nodes:readonly PlanNode[], videoIds:ReadonlySet<string>):ShotBlockingPlanRow[] {
  if (!videoIds.size) return []
  const byId = new Map(nodes.map(node => [node.id,node]))
  const images = nodes.filter(isBoundShotBlockingImage)
  const sourceFor = (meta:Record<string,unknown>) => {
    const base = byId.get(String(meta.blockingBaseImageNodeId))
    return string(record(meta.shotBlockingReuse).videoId) ?? string(record(meta.shotBlockingPending).sourceVideoId)
      ?? (base && isBoundShotBlockingImage(base) ? string(base.meta?.blockingForVideoNodeId) : undefined)
  }
  const children = new Map<string,string[]>()
  for (const image of images) {
    const sourceId = sourceFor(image.meta!)
    if (!sourceId) continue
    const targets = children.get(sourceId) ?? []
    targets.push(String(image.meta!.blockingForVideoNodeId))
    children.set(sourceId,targets)
  }
  const related = new Set(videoIds)
  for (const id of related) for (const next of children.get(id) ?? []) related.add(next)
  return images.flatMap(image => {
    const meta = image.meta!, video = byId.get(String(meta.blockingForVideoNodeId))
    if (video?.kind !== 'video' || !related.has(video.id)) return []
    const reuse = record(meta.shotBlockingReuse), pending = record(meta.shotBlockingPending)
    const sourceId = sourceFor(meta)
    const source = byId.get(sourceId ?? '')
    const mode = reuse.videoId || pending.mode === 'reuse' ? 'reuse'
      : sourceId || image.references?.length || (Array.isArray(meta.referenceImageUrls) && meta.referenceImageUrls.length) ? 'edit' : 'initial'
    // Previously staged continuations give a first-shot-only request its actual follow-up model.
    if (!videoIds.has(video.id) && (mode === 'initial' || image.result)) return []
    const result = record(image.result)
    const modelKey = string(meta.modelKey) ?? string(result.model)
    const vendor = string(meta.modelVendor) ?? string(meta.vendor)
    return [{ imageId:image.id, videoTitle:video.title?.trim() || video.id, mode,
      state:image.result ? 'available' : pending.sourceVideoId ? 'waiting' : 'planned',
      ...(mode !== 'initial' && {sourceTitle:source?.title?.trim() || (sourceId ? '已指定的前镜' : '参考槽中的图片')}),
      ...(mode !== 'reuse' && {modelKey,vendor}),
    }]
  })
}

const clean = (value:unknown, limit = 180) => string(value)?.slice(0,limit).replace(asciiControls,' ').trim() || undefined
export function sanitizeShotBlockingChatPlan(value:unknown):ShotBlockingChatPlan | undefined {
  const plan = record(value), canvasId = clean(plan.canvasId,300)
  if (!canvasId || !Array.isArray(plan.rows)) return
  const rows:ShotBlockingPlanRow[] = []
  for (const input of plan.rows.slice(0,500)) {
    const raw = record(input), imageId = clean(raw.imageId,300), videoTitle = clean(raw.videoTitle)
    if (!imageId || !videoTitle || !['initial','edit','reuse'].includes(String(raw.mode)) ||
        !['planned','waiting','available','authorized'].includes(String(raw.state))) continue
    rows.push({imageId,videoTitle,mode:raw.mode as ShotBlockingPlanRow['mode'],state:raw.state as ShotBlockingPlanRow['state'],
      sourceTitle:clean(raw.sourceTitle),vendor:clean(raw.vendor),vendorLabel:clean(raw.vendorLabel),modelKey:clean(raw.modelKey),modelLabel:clean(raw.modelLabel)})
  }
  const choice=record(plan.savedEditModel), vendor=clean(choice.vendor), modelKey=clean(choice.modelKey)
  if (rows.length) return {canvasId,scene:clean(plan.scene),rows,...(vendor && modelKey &&
    {savedEditModel:{vendor,vendorLabel:clean(choice.vendorLabel),modelKey,modelLabel:clean(choice.modelLabel),...(choice.unavailable===true && {unavailable:true as const})}})}
}
