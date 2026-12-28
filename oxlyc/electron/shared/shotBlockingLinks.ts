type ShotNode = { id: string; kind: string; title?: string; shotIndex?: number; meta?: Record<string, unknown> }

export type ShotBlockingLink = {
  videoId: string
  videoTitle: string
  startImageId?: string
  startImageTitle?: string
  endImageId?: string
  endImageTitle?: string
  momentImageId?: string
  momentImageTitle?: string
  note?: string
}

export type ShotBlockingEndpoints = { startVideoId: string | null; endVideoId: string | null; note?: string }

export function hasAssignedShotBlockingReferences(node:ShotNode):boolean {
  // Early projects saved the endpoint assignments before the editable @ list was introduced.
  return node.meta?.shotBlockingReferenceMentions===true || !!node.meta?.shotBlockingEndpoints
}

export function isBoundShotBlockingImage(node: ShotNode): boolean {
  const videoId = node.meta?.blockingForVideoNodeId
  return node.kind === 'image' && typeof videoId === 'string' && node.meta?.sceneDraftKey === 'shot-blocking:' + videoId &&
    !node.meta.projectReferenceProxy && !node.meta.classificationMirrorOf
}

export function genericShotDrawingTitle(title?: string) {
  return !title?.trim() || /^(?:人物|镜头|逐镜)?站位(?:图|线稿)?$/u.test(title.trim())
}

/** Keep the shot identity on new cards. Sequence roles can change as more drawings are added. */
export function shotDrawingTitle(video: Pick<ShotNode, 'title' | 'shotIndex'>, title?: string) {
  if (title && !genericShotDrawingTitle(title)) return title
  const name = video.title?.trim().replace(/\s*[（(]\s*\d+(?:\.\d+)?\s*(?:秒|s|secs?|seconds?)\s*[）)]$/iu, '').trim()
  const label = video.shotIndex && (!name || /^(?:视频(?:节点)?|未命名(?:视频)?|Video)$/iu.test(name)) ? '镜' + video.shotIndex : name
  return label ? label + ' · 站位图' : '站位图'
}

export function shotBlockingSourceTitle(image: ShotNode, video?: ShotNode) {
  const title=video?.title?.trim() || ''
  const shot=title.match(/^N\d+/i)?.[0] ?? title
  if (image.title && video && (image.title === shotDrawingTitle(video) || (shot && image.title.startsWith(shot + ' · ')))) return image.title
  return [shot,image.title || '站位'].filter(Boolean).join(' · ')
}

/** Map each shot's start, end and mid-shot positions to diagram cards for ordinary image references. */
export function shotBlockingLinksForCanvas(nodes: readonly ShotNode[]): ShotBlockingLink[] {
  const byVideo = new Map<string, ShotNode>()
  const byId = new Map(nodes.map(node => [node.id, node]))
  for (const image of nodes) {
    const videoId = image.meta?.blockingForVideoNodeId
    if (typeof videoId === 'string' && isBoundShotBlockingImage(image) && !byVideo.has(videoId)) byVideo.set(videoId, image)
  }
  const label = (image: ShotNode) => shotBlockingSourceTitle(image,byId.get(String(image.meta?.blockingForVideoNodeId)))
  const links: ShotBlockingLink[] = []
  for (const video of nodes) {
    if (video.kind!=='video' || video.meta?.projectReferenceProxy || video.meta?.classificationMirrorOf) continue
    const videoId=video.id, image=byVideo.get(videoId)
    const explicit=video.meta?.shotBlockingEndpoints as ShotBlockingEndpoints | undefined
    if (!image && !explicit) continue
    const pending=image?.meta?.shotBlockingPending as { mode?:string; sourceVideoId?:string } | undefined
    const reused=image?.meta?.shotBlockingReuse as {videoId?:string; imageNodeId?:string} | undefined
    const source=reused?.videoId ? byVideo.get(reused.videoId) : pending?.sourceVideoId ? byVideo.get(pending.sourceVideoId) : byId.get(String(image?.meta?.blockingBaseImageNodeId))
    const isReuse=!!reused || pending?.mode === 'reuse'
    const start=explicit ? byVideo.get(explicit.startVideoId ?? '') : reused || pending || image?.meta?.blockingBaseImageNodeId ? source : image
    const end=explicit ? byVideo.get(explicit.endVideoId ?? '') : isReuse ? source : image
    const moment=explicit && image!==start && image!==end && !isReuse ? image : undefined
    links.push({videoId, videoTitle:video.title || '视频',
      ...(start && {startImageId:start.id,startImageTitle:label(start)}),
      ...(end && {endImageId:end.id,endImageTitle:label(end)}),
      ...(moment && {momentImageId:moment.id,momentImageTitle:label(moment)}),
      ...(explicit?.note && {note:explicit.note})})
  }
  return links
}
