import type { GenerationCanvasEdge, GenerationCanvasNode } from '../model/generationCanvasTypes'
import { connectNodes, createGenerationNode } from '../model/graphOps'
import { FALLBACK_CATEGORY_ID } from '../../project/projectCategories'
import { useProjectCanvasStore } from '../../project/projectCanvasStore'
import { useWorkbenchStore } from '../../workbenchStore'
import { withCategoryDefaultVisualTag } from '../model/nodeClassification'
import { createNodeId } from '../store/canvasIds'
import { getInsertionViewport } from '../store/insertionViewport'
import { resolveInsertionPosition } from '../store/resolveInsertionPosition'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { selectConnectionEdgeMode, validateReferenceEdge } from '../agent/referenceEdgeCapability'
import { currentMentionReferences } from './mentionCandidates'
import type { ProjectReferenceCandidate } from './magicReferenceLinks'
import { resolveReferenceSlots } from '../runner/referenceSlots'
import { referenceSlotStorage } from './controls/archetypeMeta'
import { NODE_VISUAL_TAG_TARGET_CATEGORY, readNodeAudioTag, readNodeVisualTag } from './nodeVisualTag'

type MagicReferenceLinkResult = { status: 'connected' | 'already'; nodeId: string } | { status: 'unsupported' | 'full' }

function withoutUpload(target: GenerationCanvasNode, url: string): GenerationCanvasNode {
  const meta = { ...target.meta }
  let changed = false
  for (const kind of ['audio_ref', 'image_ref', 'video_ref', 'first_frame', 'last_frame', 'source_video'] as const) {
    const key = referenceSlotStorage({ kind })!.metaKey
    const value = meta[key]
    if (Array.isArray(value) && value.includes(url)) {
      meta[key] = value.filter(item => item !== url)
      changed = true
    } else if (value === url) {
      delete meta[key]
      changed = true
    }
  }
  return changed ? { ...target, meta } : target
}

function sourceEdges(targetId: string, url: string, nodes: GenerationCanvasNode[], edges: GenerationCanvasEdge[]) {
  const incoming = edges.filter(edge => edge.target === targetId)
  if (!incoming.length) return incoming
  const sources = new Set(nodes.filter(node => node.result?.url === url).map(node => node.id))
  return incoming.filter(edge => sources.has(edge.source))
}

function referenceCategory(candidate: ProjectReferenceCandidate): string {
  const original = candidate.node
  const categories = useWorkbenchStore.getState().categories
  let classification = original.categoryId
  if (!classification || classification === FALLBACK_CATEGORY_ID) {
    const mirror = useProjectCanvasStore.getState().canvases.find(canvas => canvas.id === candidate.canvasId)?.snapshot.nodes
      .find(node => node.meta?.classificationMirrorOf === original.id && node.result?.url === candidate.url)
    const tag = readNodeVisualTag(original)
    if (mirror?.categoryId) classification = mirror.categoryId
    else if (tag) classification = NODE_VISUAL_TAG_TARGET_CATEGORY[tag]
    else if (readNodeAudioTag(original)) classification = 'audio'
  }
  return categories.find(category => category.id === classification && !category.isHidden)?.id || FALLBACK_CATEGORY_ID
}

function referenceAssetNode(candidate: ProjectReferenceCandidate, target: GenerationCanvasNode, nodes: GenerationCanvasNode[]): GenerationCanvasNode {
  const original = candidate.node
  const categoryId = referenceCategory(candidate)
  const kind = candidate.assetKind === 'audio' ? 'audio' : 'asset'
  const node = createGenerationNode({ id: createNodeId(kind), kind, title: candidate.title })
  const mediaMeta = Object.fromEntries(['fileName', 'audioFilename', 'audioMime', 'visualTag', 'visualTagSource', 'audioTag',
    'dramaAssetId', 'dramaDisplayName', 'dramaImageVersionId', 'assetId', 'assetType', 'referenceTag', 'referenceAliases',
    'imageWidth', 'imageHeight', 'videoWidth', 'videoHeight', 'videoDuration', 'durationSec', 'ratio', 'hasAudio']
    .filter(key => original.meta?.[key] != null).map(key => [key, original.meta![key]]))
  const { id, thumbnailUrl, providerUrl, durationSeconds, assetId, assetName, assetRefId, createdAt } = original.result!
  node.result = { id, type: candidate.assetKind, url: candidate.url, thumbnailUrl, providerUrl, durationSeconds, assetId, assetName, assetRefId, createdAt }
  node.status = 'success'
  node.categoryId = categoryId
  node.meta = withCategoryDefaultVisualTag(mediaMeta, categoryId)
  if (original.size) node.size = { ...original.size }
  const siblings = nodes.filter(item => (item.categoryId || FALLBACK_CATEGORY_ID) === categoryId)
  const anchor = (target.categoryId || FALLBACK_CATEGORY_ID) === categoryId ? target.position : node.position
  node.position = resolveInsertionPosition(kind, anchor, siblings, { node, viewport: getInsertionViewport(categoryId) })
  return node
}

/** Plan against the actual model slots before inserting media or replacing any existing edge. */
export function connectMagicReferenceCandidate(targetId: string, candidate: ProjectReferenceCandidate, replaceUrl?: string,
  commit = (change: () => void) => change()): MagicReferenceLinkResult {
  const store = useGenerationCanvasStore.getState()
  const live = store.nodes.find(node => node.id === targetId)
  if (!live || live.locked) return { status: 'unsupported' }
  const assetId = candidate.node.meta?.dramaAssetId || candidate.node.meta?.assetId
  const existing = candidate.currentCanvas
    ? store.nodes.find(node => node.id === candidate.nodeId && node.result?.url === candidate.url)
    : store.nodes.find(node => node.id !== targetId && node.meta?.projectReferenceProxy !== true &&
      node.result?.url === candidate.url && node.result.type === candidate.assetKind &&
      (assetId ? (node.meta?.dramaAssetId || node.meta?.assetId) === assetId : node.title.trim() === candidate.title))
  if ((!existing && candidate.currentCanvas) || existing?.id === targetId || !candidate.node.result) return { status: 'unsupported' }
  const source = existing || referenceAssetNode(candidate, live, store.nodes)
  // The published card is authoritative on an explicit attachment. Preserve a title the
  // user changed on this canvas, while indexing both it and the card's latest spelling.
  const cardName = candidate.canvasId === 'project-assets' && candidate.node.meta?.dramaAssetId ? candidate.title : undefined
  const newTitle = existing?.title === existing?.meta?.dramaDisplayName ? cardName : existing?.title
  const aliases = [...new Set([...(candidate.aliases ?? []), cardName, existing?.meta?.dramaDisplayName]
    .filter((s): s is string => typeof s === 'string' && !!s && s !== newTitle))]
  const needsRefresh = !!cardName && !!existing && !existing.locked &&
    (existing.meta?.dramaDisplayName !== cardName || existing.meta.referenceTag !== '@' + newTitle ||
      JSON.stringify(existing.meta.referenceAliases) !== JSON.stringify(aliases))
  const refresh = () => {
    if (needsRefresh && existing) store.updateNode(existing.id, { title: newTitle,
      meta: { ...existing.meta, dramaDisplayName: cardName, referenceTag: '@' + newTitle, referenceAliases: aliases } }, { undo: false })
  }
  if (existing && store.edges.some(edge => edge.target === targetId && edge.source === source.id)) {
    const current = currentMentionReferences(live, store.nodes, store.edges)
    if (current.some(ref => ref.url === candidate.url)) {
      const staleUrl = replaceUrl && replaceUrl !== candidate.url && current.some(ref => ref.url === replaceUrl)
      if (staleUrl || needsRefresh) commit(() => { refresh(); if (staleUrl) disconnectMagicReferenceUrl(targetId, replaceUrl!) })
      return { status: 'already', nodeId: source.id }
    }
  }

  // An old project may attach this same URL as a file or through a proxy. Replace it with the chosen local node.
  const replaced = new Set([candidate.url])
  if (replaceUrl) replaced.add(replaceUrl)
  let target = live
  const removed = new Set<GenerationCanvasEdge>()
  for (const url of replaced) {
    target = withoutUpload(target, url)
    for (const edge of sourceEdges(targetId, url, store.nodes, store.edges)) removed.add(edge)
  }
  const nodes = existing ? store.nodes : [...store.nodes, source]
  const edges = removed.size ? store.edges.filter(edge => !removed.has(edge)) : store.edges
  const before = currentMentionReferences(target, nodes, edges)
  const slots = resolveReferenceSlots(target, nodes, edges).filter(slot => slot.accept.includes(candidate.assetKind)
    && !(slot.slotKind === 'first_frame' && candidate.assetKind === 'video'))
  if (!slots.length) return { status: 'unsupported' }
  const available = slots.filter(slot => slot.fills.length < slot.max)
  if (!available.length) return { status: 'full' }
  const preferred = selectConnectionEdgeMode(source, target, edges.filter(edge => edge.target === targetId))
  const modes = new Set([preferred, ...available.flatMap(slot =>
    slot.slotKind === 'first_frame' || slot.slotKind === 'last_frame' ? [slot.slotKind] : [])])
  for (const mode of modes) {
    if (!validateReferenceEdge(source, target, mode).ok) continue
    const nextEdges = connectNodes(edges, source.id, targetId, mode)
    const urls = new Set(currentMentionReferences(target, nodes, nextEdges).map(ref => ref.url))
    if (!urls.has(candidate.url) || !before.every(ref => urls.has(ref.url))) continue
    commit(() => {
      if (!existing) store.restoreGraph([source], [])
      else refresh()
      if (target !== live || removed.size) for (const url of replaced) disconnectMagicReferenceUrl(targetId, url)
      store.connectNodes(source.id, targetId, mode)
    })
    return { status: 'connected', nodeId: source.id }
  }
  return { status: 'full' }
}

export function disconnectMagicReferenceUrl(targetId: string, url: string): void {
  const state = useGenerationCanvasStore.getState()
  const target = state.nodes.find(node => node.id === targetId)
  if (!target) return
  const cleaned = withoutUpload(target, url)
  if (cleaned !== target) state.updateNode(targetId, { meta: cleaned.meta })
  for (const edge of sourceEdges(targetId, url, state.nodes, state.edges)) {
    state.disconnectEdge(edge.id)
    const latest = useGenerationCanvasStore.getState()
    const source = latest.nodes.find(node => node.id === edge.source)
    if (source?.meta?.projectReferenceProxy === true && !latest.edges.some(item => item.source === source.id || item.target === source.id)) {
      latest.deleteNode(source.id)
    }
  }
}
