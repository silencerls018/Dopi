import { createContext } from 'react'
import { isBoundShotBlockingImage, shotDrawingTitle } from '../../../../electron/shared/shotBlockingLinks'
import type { GenerationCanvasEdge, GenerationCanvasNode } from '../model/generationCanvasTypes'

type SourceMode = 'base' | 'reuse'
type DrawingSource = {
  id: string
  mode: SourceMode
  pending: boolean
  historical: boolean
}

export type ShotDrawingCaption = {
  title: string
  shot: string
  role: 'first' | 'middle' | 'last' | 'unknown'
  source?: DrawingSource
  missing?: boolean
  next: string[]
}

export const ShotDrawingCaptions = createContext<ReadonlyMap<string, ShotDrawingCaption>>(new Map())

// These arrows describe where the drawing came from. They never feed reference slots,
// generation scheduling, or the document's editable material connections.
const origin = Symbol('shot drawing source')
export type ShotDrawingArrow = GenerationCanvasEdge & { [origin]: DrawingSource }
export function drawingSource(edge: GenerationCanvasEdge) {
  return (edge as Partial<ShotDrawingArrow>)[origin]
}

function shortShot(video: GenerationCanvasNode) {
  const name = video.title?.trim() ?? ''
  return name.match(/^(N\d+[A-Z]?)(?!\w)/iu)?.[1] ??
    name.match(/(?:^|[·｜|])\s*(?:镜头?|第)?\s*(\d+[A-Z]?)(?=镜|[\s·｜|：:（(]|$)/iu)?.[1] ??
    name.match(/(?:镜头?|第(?=\s*\d+\s*镜))\s*(\d+)/u)?.[1] ??
    (video.shotIndex ? String(video.shotIndex).padStart(2, '0') : name)
}

/** Follow saved identities, including waiting drafts and deliberately pinned older versions.
 * An opening/closing assignment on a video does not imply an image edit. */
function sourceFor(
  image: GenerationCanvasNode,
  drawings: Map<string, GenerationCanvasNode>,
  byVideo: Map<string, GenerationCanvasNode | null>,
): DrawingSource | undefined {
  const meta = image.meta!
  const plan = meta.shotBlockingPending as { mode?: string; sourceVideoId?: string } | undefined
  const reuse = meta.shotBlockingReuse as { imageNodeId?: string; videoId?: string; resultId?: string } | undefined
  let source: GenerationCanvasNode | null | undefined
  if (plan) {
    if (plan.mode !== 'edit' && plan.mode !== 'reuse') return
    source = byVideo.get(plan.sourceVideoId ?? '')
  } else if (reuse) {
    source = reuse.imageNodeId ? drawings.get(reuse.imageNodeId) : byVideo.get(reuse.videoId ?? '')
    if (reuse.videoId && reuse.videoId !== source?.meta?.blockingForVideoNodeId) return
    if (reuse.resultId && image.result && image.result.id !== reuse.resultId) return
  } else if (typeof meta.blockingBaseImageNodeId === 'string') {
    source = drawings.get(meta.blockingBaseImageNodeId)
  }
  if (!source || source.id === image.id || source.meta?.blockingForVideoNodeId === meta.blockingForVideoNodeId) return
  if (plan) return { id: source.id, mode: plan.mode === 'reuse' ? 'reuse' : 'base', pending: true, historical: false }
  const resultId = reuse ? reuse.resultId : meta.blockingBaseResultId
  const url = reuse ? image.result?.url : image.references?.[0]
  const historical = resultId ? resultId !== source.result?.id : !!url && url !== source.result?.url
  if (url && source.result?.url !== url) {
    const pinned = source.history?.some(item => item.url === url && (!resultId || item.id === resultId))
    // A pinned file may outlive the original node's limited history.
    const retained = historical && resultId && (reuse || (Array.isArray(meta.referenceImageUrls) && meta.referenceImageUrls[0] === url))
    if (!pinned && !retained) return
  }
  return { id: source.id, mode: reuse ? 'reuse' : 'base', pending: false, historical }
}

export function shotDrawingGraph(nodes: GenerationCanvasNode[], edges: GenerationCanvasEdge[]) {
  const drawings = new Map<string, GenerationCanvasNode>()
  const byVideo = new Map<string, GenerationCanvasNode | null>()
  const captions = new Map<string, ShotDrawingCaption>()
  for (const node of nodes) {
    if (!isBoundShotBlockingImage(node)) continue
    drawings.set(node.id, node)
    const id = String(node.meta?.blockingForVideoNodeId)
    byVideo.set(id, byVideo.has(id) ? null : node)
  }
  if (!drawings.size) return { edges, captions }
  const videos = new Map(nodes.filter(node => node.kind === 'video' && !node.meta?.projectReferenceProxy &&
    !node.meta?.classificationMirrorOf).map(node => [node.id, node]))
  const connected = new Set(edges.filter(edge => drawings.has(edge.target)).map(edge => JSON.stringify([edge.source, edge.target])))
  const arrows: ShotDrawingArrow[] = []
  for (const image of drawings.values()) {
    const meta = image.meta!
    const video = videos.get(String(meta.blockingForVideoNodeId))
    const source = sourceFor(image, drawings, byVideo)
    const missing = !source && !!(meta.shotBlockingPending || meta.shotBlockingReuse || meta.blockingBaseImageNodeId)
    const title = !video || meta.canvasTitleOverride ? image.title : shotDrawingTitle(video, image.title)
    captions.set(image.id, {
      title, shot: video ? shortShot(video) : title, source, missing, next: [],
      role: !missing && (meta.shotBlockingFirstInScene || meta.shotBlockingNewSpace) ? 'first' : 'unknown',
    })
  }
  for (const [target, caption] of captions) {
    const link = caption.source
    if (!link) continue
    captions.get(link.id)!.next.push(target)
    const pair = JSON.stringify([link.id, target])
    if (!connected.has(pair)) arrows.push({ id: 'drawing-source:' + pair, source: link.id, target, [origin]: link })
  }
  for (const caption of captions.values()) {
    if (caption.source) caption.role = caption.next.length ? 'middle' : 'last'
    else if (!caption.missing && caption.next.length) caption.role = 'first'
  }
  return { edges: arrows.length ? edges.concat(arrows) : edges, captions }
}
