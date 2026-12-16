import { explicitShotDiagramReferenceUrls, rowsForLink, selectedShotBlockingLink } from './shotBlockingMentions'
import { hasAssignedShotBlockingReferences, isBoundShotBlockingImage, shotBlockingLinksForCanvas, type ShotBlockingLink } from './shotBlockingLinks'
import { isVideoReferenceImageUrl } from './drama/videoCardSubmission'

type MediaNode = { id:string; kind:string; prompt?:string; meta?:Record<string,unknown>; result?:unknown; history?:unknown }
type MediaEdge = { id:string; source:string; target:string; mode?:string; order?:number; viaPromptReference?:boolean }

function mediaUrls(result: unknown): string[] {
  if (!result || typeof result !== 'object') return []
  const row = result as Record<string,unknown>
  return [row.url, row.providerUrl].filter((url):url is string =>
    typeof url === 'string' && /^(?:https?:\/\/|file:\/\/\/|oxlyc-local:\/\/asset\/)/i.test(url))
}

/** A single canvas pass may check hundreds of connected videos against these same sources. */
export function createPromptMediaIndex(nodes: readonly MediaNode[]) {
  const byId = new Map(nodes.map(node => [node.id,node]))
  let links: Map<string, ShotBlockingLink> | undefined
  const owned = new Map<string, MediaNode>()
  function assigned(video: MediaNode) {
    if (!links) {
      links = new Map()
      for (const link of shotBlockingLinksForCanvas(nodes)) {
        if (!links.has(link.videoId)) links.set(link.videoId, link)
      }
      for (const node of nodes) {
        const id = node.meta?.blockingForVideoNodeId
        if (typeof id === 'string' && !owned.has(id) && isBoundShotBlockingImage(node)) owned.set(id, node)
      }
    }
    const link = links.get(video.id)
    const own = owned.get(video.id)
    return link && { link: selectedShotBlockingLink(video,link,byId,own), own }
  }
  return { byId, assigned }
}

/** An @ chip selects a file. Its graph edge must not replace it with the source's newer result. */
export function promptMediaEdgeInputs(target: MediaNode | undefined, nodes: readonly MediaNode[], edges: readonly MediaEdge[], index?: ReturnType<typeof createPromptMediaIndex>) {
  const pinnedEdgeIds = new Set<string>()
  const diagramEdgeIds = new Set<string>()
  const connected = new Set<string>()
  let pendingEndpoint = false
  if (target?.kind === 'video') {
    const incoming = edges.filter(edge => edge.target === target.id && (!edge.mode || edge.mode === 'reference' || edge.mode === 'character_ref'))
    if (incoming.length) index ??= createPromptMediaIndex(nodes)
    const sources = index?.byId
    const assigned = hasAssignedShotBlockingReferences(target) && incoming.some(edge => edge.viaPromptReference) ?
      index?.assigned(target) : undefined
    const link = assigned?.link
    const planned = [link?.startImageId,link?.endImageId,link?.momentImageId]
    const rows = link && sources ? rowsForLink(link,sources,assigned?.own) : []
    for (const edge of incoming.sort((a,b) => (a.order ?? Infinity) - (b.order ?? Infinity))) {
      const source = sources?.get(edge.source)
      if (!source) continue
      const diagram = source.kind === 'image' && !source.meta?.projectReferenceProxy && !source.meta?.classificationMirrorOf &&
        (typeof source.meta?.blockingForVideoNodeId === 'string' ||
        (!!source.meta?.sceneBlockingSceneId && ['A','B'].includes(String(source.meta.sceneBlockingSlot))))
      if (diagram) diagramEdgeIds.add(edge.id)
      const history = Array.isArray(source.history) ? source.history : []
      const result = source.result ?? history[0]
      const current = mediaUrls(result)
      const endpoint = planned.includes(source.id)
      const row = endpoint ? rows.find(r => r.imageId === source.id) ??
        rows.find(r => current.includes(r.url)) : undefined
      const mentioned = target.prompt?.includes('@[asset:') ?
        explicitShotDiagramReferenceUrls(target.prompt,[...current,...history.flatMap(mediaUrls),...(row ? [row.url] : [])]) : []
      if (edge.viaPromptReference === true) {
        pinnedEdgeIds.add(edge.id)
        if (endpoint && !mentioned.length) {
          if (row) connected.add(row.url)
          else pendingEndpoint = true
        }
        continue
      }
      if (mentioned.length && (diagram || mentioned.some(url => !current.includes(url)))) pinnedEdgeIds.add(edge.id)
      else if (diagram && current[0]) {
        const kind = (result as { type?:string })?.type
        if (kind === 'image' || (!kind && isVideoReferenceImageUrl(current[0]))) connected.add(current[0])
      }
    }
  }
  return { pinnedEdgeIds, diagramEdgeIds, connectedDiagramUrls:[...connected], pendingEndpoint }
}
