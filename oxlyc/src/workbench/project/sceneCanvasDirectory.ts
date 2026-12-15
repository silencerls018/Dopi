import { readBlockingNodeExcerpt } from '../../../electron/shared/blockingNodeExcerpt'
import { applyBlockingReference } from '../../../electron/shared/blockingShot'
import { shotBlockingDraftKey } from '../../../electron/shared/shotBlockingDraft'
import { shotCueWriteBlockReason } from '../../../electron/shared/shotCueWriteBlockReason'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'

type Node = GenerationCanvasNode
type Scene = { id: string; snapshot: { nodes: readonly Node[] } }
type Target = { canvasId: string; node: Node }
const text = (value: unknown) => typeof value === 'string' ? value.trim() : ''
const proxy = (node: Node) => Boolean(node.meta?.projectReferenceProxy || node.meta?.classificationMirrorOf)
const normalized = (value: string) => value.replace(/\r\n?/gu, '\n').trim()
const withoutTimingSuffix = (title: string) => title.replace(/\s*[（(]\s*\d+(?:\.\d+)?\s*(?:秒|s)\s*[）)]$/iu, '').trim()

function blockingImageState(node: Node) {
  const hasImage = Boolean(node.result?.type === 'image' && node.result.url)
  const vendor = text(node.meta?.modelVendor), modelKey = text(node.meta?.modelKey)
  return { status: node.status || 'idle', hasImage, ...(hasImage && vendor && { vendor }), ...(hasImage && modelKey && { modelKey }) }
}

function classifyVideo(node: Node, drafts: Map<string, Target[]>) {
  if (proxy(node)) return { shotRole: 'reference' }
  if (text(node.meta?.sceneDraftKey)) return { shotRole: 'draft' }
  const meta = node.meta
  if (!text(meta?.markdownPromptSourceNodeId) || !text(meta?.markdownPromptOptionId)) return { shotRole: 'video' }
  const candidates = drafts.get(withoutTimingSuffix(node.title))
  if (!candidates?.length) return { shotRole: 'video' }
  if (candidates.length !== 1) return { shotRole: 'review' }
  const target = candidates[0]
  const prompt = node.prompt || ''
  const other = target.node.prompt || ''
  const samePrompt = !!prompt.trim() && normalized(prompt) === normalized(other)
  if (!samePrompt) {
    const excerpt = readBlockingNodeExcerpt(prompt)
    if (!excerpt || excerpt !== readBlockingNodeExcerpt(other)) return { shotRole: 'review' }
  }
  const matchedDraft = { canvasId: target.canvasId, nodeId: target.node.id, matchedBy: samePrompt ? 'wholePrompt' : 'scriptExcerpt' }
  const baseline = text(meta?.markdownLastSyncedPrompt)
  // A changed import with its own direction, selected references or render history may be an intentional alternate take.
  if (!baseline || meta?.markdownPromptSyncStatus !== 'synced' || node.locked || node.regeneratedFrom || node.derivedFrom
    || node.result || node.history?.length || node.runs?.length || (node.status && node.status !== 'idle')
    || (!samePrompt && normalized(applyBlockingReference(prompt, '')) !== normalized(applyBlockingReference(baseline, ''))))
    return { shotRole: 'review', possibleSourceCopyOf: matchedDraft }
  return { shotRole: 'sourceCopy', sourceCopyOf: matchedDraft }
}

/** Inventory keeps every node. Only a uniquely matched, untouched Markdown import can be linked as a script copy. */
export function listSceneCanvasNodes(scenes: readonly Scene[], target: Scene, offset: number, limit = 100) {
  const drafts = new Map<string, Target[]>()
  for (const scene of scenes) {
    for (const node of scene.snapshot.nodes) {
      if (node.kind !== 'video' || proxy(node) || !text(node.meta?.sceneDraftKey)) continue
      const title = withoutTimingSuffix(node.title)
      const matches = drafts.get(title) || []
      matches.push({ canvasId: scene.id, node })
      drafts.set(title, matches)
    }
  }
  const images = new Map<string, ({ id: string } & ReturnType<typeof blockingImageState>)[]>()
  for (const node of target.snapshot.nodes) {
    const videoId = text(node.meta?.blockingForVideoNodeId)
    if (node.kind !== 'image' || proxy(node) || !videoId || node.meta?.sceneDraftKey !== shotBlockingDraftKey(videoId)) continue
    const entries = images.get(videoId) || []
    entries.push({ id: node.id, ...blockingImageState(node) })
    images.set(videoId, entries)
  }
  return target.snapshot.nodes.slice(offset, offset + limit).map(node => {
    const sceneDraftKey = text(node.meta?.sceneDraftKey)
    const blockingForVideoNodeId = text(node.meta?.blockingForVideoNodeId)
    const cueWriteBlockReason = node.kind === 'video' && shotCueWriteBlockReason(node)
    return { id: node.id, title: node.title, kind: node.kind, ...(sceneDraftKey && { sceneDraftKey }),
      ...(cueWriteBlockReason && { cueWriteBlockReason, nodeStatus: node.status || 'idle' }),
      ...(node.kind === 'video' && { ...classifyVideo(node, drafts), blockingImages: images.get(node.id) || [] }),
      ...(node.kind === 'image' && blockingForVideoNodeId && { blockingForVideoNodeId, ...blockingImageState(node) }) }
  })
}
