import { videoAssetReferenceRange } from '../../../../electron/shared/assetReferenceName'
import { blockingDiagramUrls } from '../../../../electron/shared/blockingVideoReferences'
import { shotBlockingMentionRows } from '../../../../electron/shared/shotBlockingMentions'
import { isBoundShotBlockingImage, shotDrawingTitle } from '../../../../electron/shared/shotBlockingLinks'
import { encodeMention } from '../../assets/promptMentions'
import type { GenerationCanvasEdge, GenerationCanvasNode } from '../model/generationCanvasTypes'
import { resolveReferenceNumbering } from './referenceNumbering'
import type { MentionCandidate } from './mentionCandidates'

/** A manual choice pins the completed file, including a previous version used for a shot's starting position. */
export function shotDiagramMentionChoices(target:GenerationCanvasNode,nodes:readonly GenerationCanvasNode[],query:string):MentionCandidate[] {
  if (target.kind !== 'video') return []
  const known = new Set(blockingDiagramUrls([], nodes))
  const candidates = new Map<string, MentionCandidate>()
  const add = (url:string, title:string, imageId:string, thumbUrl?:string) => {
    if (candidates.has(url) || !known.has(url) || !/^(?:https?:\/\/|oxlyc-local:\/\/asset\/|file:\/\/)/i.test(url)) return
    if (!title.toLowerCase().includes(query.trim().toLowerCase())) return
    candidates.set(url,{key:'shot-diagram:'+imageId+':'+url, group:'canvas', assetKind:'image', sourceNodeId:imageId, label:title, url, thumbUrl})
  }
  const roles = { start:'起始站位图', end:'结束站位图', both:'起止站位图', moment:'镜中站位图' }
  for (const row of shotBlockingMentionRows(target,nodes))
    add(row.url,'本镜'+roles[row.role]+' · '+row.title,row.imageId)
  const videos = new Map(nodes.filter(node => node.kind === 'video').map(node => [node.id, node]))
  for (const node of nodes) {
    if (node.kind !== 'image' || node.result?.type !== 'image' || !node.result.url) continue
    if (!isBoundShotBlockingImage(node) && !(node.meta?.sceneBlockingSceneId && ['A','B'].includes(String(node.meta.sceneBlockingSlot)))) continue
    const shot = videos.get(String(node.meta?.blockingForVideoNodeId))
    const title = shot && !node.meta?.canvasTitleOverride ? shotDrawingTitle(shot, node.title) : node.title
    add(node.result.url,'同场站位图 · '+(title || node.id),node.id,node.result.thumbnailUrl)
  }
  return [...candidates.values()]
}

/** Only a file shared by several unrelated drawings needs an explicit source before the chip is written. */
export function selectedSharedDiagramSource(target:GenerationCanvasNode,nodes:readonly GenerationCanvasNode[],
  edges:readonly GenerationCanvasEdge[],choiceKey:string,url:string) {
  const matching=nodes.filter(node=>node.kind==='image' && isBoundShotBlockingImage(node) &&
    [node.result,...(node.history || [])].some(item=>item?.type==='image' && item.url===url))
  if (matching.length<2 || shotBlockingMentionRows(target,nodes).some(row=>row.url===url)) return
  if (edges.some(e=>e.target===target.id && (!e.mode || e.mode==='reference' || e.mode==='character_ref') && matching.some(n=>n.id===e.source))) return
  return matching.find(n=>choiceKey==='shot-diagram:'+n.id+':'+url && n.result?.url===url)
}

export function shotDiagramMentionForInsert(target:GenerationCanvasNode,nodes:readonly GenerationCanvasNode[],
  edges:readonly GenerationCanvasEdge[],url:string) {
  if (!shotDiagramMentionChoices(target,nodes,'').some(choice => choice.url === url)) return
  const prompt = target.prompt || ''
  const section = videoAssetReferenceRange(prompt)
  const marker = encodeMention(url)
  const withMarker = section ? prompt.slice(0,section.end) + '\n' + marker + '\n' + prompt.slice(section.end) :
    prompt + '\n[素材引用]\n' + marker
  return resolveReferenceNumbering({...target,prompt:withMarker},nodes,edges).find(entry => entry.kind==='image' && entry.url===url) ??
    {url,kind:'image' as const,index:0}
}
