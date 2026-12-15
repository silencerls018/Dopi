import { isBoundShotBlockingImage } from './shotBlockingLinks'

type Node = { id:string; kind:string; title?:string; status?:string; result?:unknown; locked?:unknown; meta?:Record<string,unknown> }
type Origin = {shotBlockingFirstInScene?:true;shotBlockingNewSpace?:string}

export function shotSpaceKey(space:string) {
  return space.normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}]+/gu,'')
}

export function rejectShotOriginParams(params:unknown) {
  if (params && typeof params === 'object' && ('shotBlockingFirstInScene' in params || 'shotBlockingNewSpace' in params))
    throw new Error('首图和新地点记录由站位放稿核实。请在逐镜草稿使用 newBlockingSpace、前镜底图或复用来源。')
}

/** Evaluate before adding each draft to the same CAS snapshot, including previous drafts in the batch. */
export function shotPlacementOrigin(nodes:readonly Node[],videoId:string,newSpace?:string):Origin {
  const videoIds = new Set(nodes.filter(n=>n.kind==='video' && !n.meta?.projectReferenceProxy && !n.meta?.classificationMirrorOf).map(n=>n.id))
  const diagrams = nodes.filter(n=>isBoundShotBlockingImage(n) && videoIds.has(String(n.meta?.blockingForVideoNodeId)))
  const current = diagrams.find(n=>n.meta?.blockingForVideoNodeId===videoId)
  const others = diagrams.filter(n=>n!==current)
  const meta = current?.meta
  const previous = typeof meta?.shotBlockingNewSpace==='string' ? meta.shotBlockingNewSpace : undefined
  if (newSpace || previous) {
    const key = shotSpaceKey(newSpace || previous!)
    if (!key || /^(?:新地点|新场景|新空间|独立首图|首图|newspace|newlocation)\d*$/u.test(key)) throw new Error('newBlockingSpace 请填写剧本里的具体新地点。')
    if (others.some(n=>typeof n.meta?.shotBlockingNewSpace==='string' && shotSpaceKey(n.meta.shotBlockingNewSpace)===key))
      throw new Error('该空间已有独立站位图。请按真实镜头 ID 指定底图或复用来源。')
    if (meta?.blockingBaseImageNodeId || meta?.shotBlockingPending || meta?.shotBlockingReuse)
      throw new Error('本镜已绑定前镜，不能同时声明独立新地点。')
    if (previous && shotSpaceKey(previous)===key) return {}
    if (newSpace) return {shotBlockingNewSpace:newSpace}
  }
  if (meta?.shotBlockingFirstInScene===true && others.some(n=>n.meta?.shotBlockingFirstInScene===true))
    throw new Error('该场出现多个未分空间的首图。请按剧本用底图、免费复用或具体新地点核对这些草稿。')
  if (previous || meta?.shotBlockingFirstInScene===true || meta?.blockingBaseImageNodeId || meta?.shotBlockingPending || meta?.shotBlockingReuse) return {}
  // Re-reading/replaying an old delivered or occupied draft must preserve the user's run.
  if (current?.result || current?.locked || ['queued','running','recoverable'].includes(current?.status ?? '')) return {}
  const endpoints = nodes.find(n=>n.id===videoId && n.kind==='video')?.meta?.shotBlockingEndpoints as {startVideoId?:unknown}|undefined
  if (!current && typeof endpoints?.startVideoId==='string' && endpoints.startVideoId!==videoId && videoIds.has(endpoints.startVideoId))
    throw new Error('本镜起始站位指向另一镜。请先放前镜并选择移位底图或免费复用；确实换地点时用 newBlockingSpace 填具体空间。视频起止端点不能代替图片底图。')
  if (!others.length || (current && others.every(n=>leadsToOpening(n,current,diagrams))))
    return {shotBlockingFirstInScene:true}
  throw new Error('同场已有逐镜站位图。位置变化请用 baseBlockingFromVideoNodeId（stage 用 baseVideoId），未变用 reuseBlockingFromVideoNodeId（reuse 用 sourceVideoId）；真正换地点请用 newBlockingSpace 填具体空间。视频起止端点只说明用图，不能代替图片底图。')
}

function leadsToOpening(node:Node,opening:Node,diagrams:Node[]) {
  const seen = new Set<string>()
  let image:Node|undefined = node
  while (image && !seen.has(image.id)) {
    if (image===opening) return true
    seen.add(image.id)
    const {shotBlockingPending,shotBlockingReuse,blockingBaseImageNodeId,blockingBaseResultId} = image.meta ?? {}
    const pending = shotBlockingPending as {sourceVideoId?:unknown;mode?:unknown}|undefined
    const reuse = shotBlockingReuse as {imageNodeId?:unknown;videoId?:unknown;resultId?:unknown}|undefined
    if (pending?.mode==='edit' || pending?.mode==='reuse') image=diagrams.find(n=>n.meta?.blockingForVideoNodeId===pending.sourceVideoId)
    else if (reuse?.resultId) image=diagrams.find(n=>n.id===reuse.imageNodeId && n.meta?.blockingForVideoNodeId===reuse.videoId)
    else if (blockingBaseResultId) image=diagrams.find(n=>n.id===blockingBaseImageNodeId)
    else return false
  }
  return false
}
