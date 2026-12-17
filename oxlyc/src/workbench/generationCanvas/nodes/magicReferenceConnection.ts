import type { GenerationCanvasEdge, GenerationCanvasNode } from '../model/generationCanvasTypes'
import { connectNodes, createGenerationNode } from '../model/graphOps'
import { FALLBACK_CATEGORY_ID } from '../../project/projectCategories'
import { useProjectCanvasStore } from '../../project/projectCanvasStore'
import { useWorkbenchStore } from '../../workbenchStore'
import { encodeMention } from '../../assets/promptMentions'
import { withCategoryDefaultVisualTag } from '../model/nodeClassification'
import { createNodeId } from '../store/canvasIds'
import { getInsertionViewport } from '../store/insertionViewport'
import { resolveInsertionPosition } from '../store/resolveInsertionPosition'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { archetypeForNode, resolveTargetModeForEdge, selectConnectionEdgeMode, validateReferenceEdge } from '../agent/referenceEdgeCapability'
import { currentMentionReferences } from './mentionCandidates'
import { shotDiagramSources } from './shotDiagramSources'
import { isReferenceUrlInProject, type ProjectReferenceCandidate } from './magicReferenceLinks'
import { resolveReferenceSlots } from '../runner/referenceSlots'
import { asUrl } from '../runner/referenceUrl'
import { applyArchetypeModeSwitch, referenceSlotStorage } from './controls/archetypeMeta'
import { explicitShotDiagramReferenceUrls } from '../../../../electron/shared/shotBlockingMentions'
import { NODE_VISUAL_TAG_TARGET_CATEGORY, readNodeAudioTag, readNodeVisualTag } from './nodeVisualTag'

type MagicReferenceLinkResult = { status: 'connected' | 'already'; nodeId: string }
  | { status: 'unavailable' | 'unsupported' | 'full' | 'conflict' }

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
  if ((!classification || classification === FALLBACK_CATEGORY_ID) && !original.meta?.canvasVisualTagOverride) {
    const mirror = useProjectCanvasStore.getState().canvases.find(canvas => canvas.id === candidate.canvasId)?.snapshot.nodes
      .find(node => node.meta?.classificationMirrorOf === original.id && node.result?.url === candidate.url)
    const tag = readNodeVisualTag(original)
    if (mirror?.categoryId) classification = mirror.categoryId
    else if (tag) classification = NODE_VISUAL_TAG_TARGET_CATEGORY[tag]
    else if (readNodeAudioTag(original)) classification = 'audio'
  }
  return categories.find(category => category.id === classification && !category.isHidden)?.id || FALLBACK_CATEGORY_ID
}

export function referenceAssetNode(candidate: ProjectReferenceCandidate, target: GenerationCanvasNode, nodes: GenerationCanvasNode[]): GenerationCanvasNode {
  const original = candidate.node
  const categoryId = referenceCategory(candidate)
  const kind = candidate.assetKind === 'audio' ? 'audio' : 'asset'
  const node = createGenerationNode({ id: createNodeId(kind), kind, title: candidate.title })
  const mediaMeta = Object.fromEntries(['fileName', 'audioFilename', 'audioMime', 'canvasTitleOverride', 'canvasVisualTagOverride', 'visualTag', 'visualTagSource', 'audioTag',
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
  if (!live || live.locked || !asUrl(candidate.url) || !candidate.node.result) return { status: 'unavailable' }
  const project = useProjectCanvasStore.getState()
  if ((candidate.projectId && candidate.projectId !== project.projectId) ||
      (project.projectId && !isReferenceUrlInProject(candidate.url, project.projectId))) return { status: 'unavailable' }
  const diagram = live.kind === 'video' && shotDiagramSources(project.activeCanvasId,store.nodes,project.canvases).urls.has(candidate.url)
  const assetId = candidate.node.meta?.dramaAssetId || candidate.node.meta?.assetId
  const pinnedDiagram = diagram && explicitShotDiagramReferenceUrls(live.prompt || '',[candidate.url]).length > 0
  const existing = candidate.currentCanvas
    ? store.nodes.find(node => node.id === candidate.nodeId && (node.result?.url === candidate.url ||
      pinnedDiagram && node.history?.some(result=>result.type==='image' && result.url===candidate.url)))
    : store.nodes.find(node => node.id !== targetId && node.meta?.projectReferenceProxy !== true &&
      node.result?.url === candidate.url && node.result.type === candidate.assetKind &&
      (assetId ? (node.meta?.dramaAssetId || node.meta?.assetId) === assetId : node.title.trim() === candidate.title))
  if ((!existing && candidate.currentCanvas) || existing?.id === targetId) return { status: 'unavailable' }
  const source = existing || referenceAssetNode(candidate, live, store.nodes)
  // The published card is authoritative on an explicit attachment. Preserve a title the
  // user changed on this canvas, while indexing both it and the card's latest spelling.
  const cardName = candidate.canvasId === 'project-assets' && candidate.node.meta?.dramaAssetId ? candidate.title : undefined
  const newTitle = existing && !existing.meta?.canvasTitleOverride && existing.title === existing.meta?.dramaDisplayName ? cardName : existing?.title
  const aliases = [...new Set([...(candidate.aliases ?? []), cardName, existing?.meta?.dramaDisplayName]
    .filter((s): s is string => typeof s === 'string' && !!s && s !== newTitle))]
  const needsRefresh = !!cardName && !!existing && !existing.locked &&
    (existing.meta?.dramaDisplayName !== cardName || existing.meta.referenceTag !== '@' + newTitle ||
      JSON.stringify(existing.meta.referenceAliases) !== JSON.stringify(aliases))
  const refresh = () => {
    if (needsRefresh && existing) store.updateNode(existing.id, { title: newTitle,
      meta: { ...existing.meta, dramaDisplayName: cardName, referenceTag: '@' + newTitle, referenceAliases: aliases } }, { undo: false })
  }
  if (existing && store.edges.some(edge => edge.target === targetId && edge.source === source.id &&
    (!diagram || !edge.mode || edge.mode==='reference' || edge.mode==='character_ref'))) {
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
  // The caller replaces this chip after the batch. Exclude it from the trial so a
  // deliberate one-for-one replacement can reuse its place among prompt references.
  if (replaceUrl && replaceUrl !== candidate.url && target.prompt?.includes(encodeMention(replaceUrl))) {
    target = { ...target, prompt: target.prompt.split(encodeMention(replaceUrl)).join('') }
  }
  const nodes = existing ? store.nodes : [...store.nodes, source]
  const edges = removed.size ? store.edges.filter(edge => !removed.has(edge)) : store.edges
  const [originalEdge] = removed.size === 1 ? removed : []
  const placement = originalEdge ? { index: store.edges.indexOf(originalEdge), order: originalEdge.order } : undefined
  const before = currentMentionReferences(target, nodes, edges)
  const archetype = diagram && archetypeForNode(target)
  const promoted = archetype && resolveTargetModeForEdge(source,target,'character_ref')
  if (archetype && promoted) target={...target,meta:applyArchetypeModeSwitch(target.meta || {},archetype,promoted)}
  const slots = resolveReferenceSlots(target, nodes, edges).filter(slot => slot.accept.includes(candidate.assetKind)
    && (!diagram || slot.slotKind === 'image_ref')
    && !(slot.slotKind === 'first_frame' && candidate.assetKind === 'video'))
  if (!slots.length) return { status: 'unsupported' }
  const available = slots.filter(slot => slot.fills.length < slot.max)
  if (!available.length) return { status: 'full' }
  const preferred = diagram ? 'character_ref' : selectConnectionEdgeMode(source, target, edges.filter(edge => edge.target === targetId))
  const modes = new Set(originalEdge?.mode && !diagram ? [originalEdge.mode, preferred] : [preferred])
  if (!diagram) {
    for (const slot of available) {
      modes.add(slot.slotKind === 'first_frame' || slot.slotKind === 'last_frame' ? slot.slotKind : 'reference')
    }
  }
  let displacesReference = false
  for (const mode of modes) {
    if (!validateReferenceEdge(source, target, mode).ok) continue
    const nextEdges = connectNodes(edges, source.id, targetId, mode, placement)
    const urls = new Set(currentMentionReferences(target, nodes, nextEdges).map(ref => ref.url))
    if (!urls.has(candidate.url)) continue
    if (before.some(ref => !urls.has(ref.url))) {
      displacesReference = true
      continue
    }
    commit(() => {
      if (!existing) store.restoreGraph([source], [])
      else refresh()
      if (target !== live || removed.size) for (const url of replaced) disconnectMagicReferenceUrl(targetId, url)
      store.connectNodes(source.id, targetId, mode, placement)
    })
    return { status: 'connected', nodeId: source.id }
  }
  return { status: displacesReference ? 'conflict' : 'unsupported' }
}

export function disconnectMagicReferenceUrl(targetId: string, url: string, directEdgesOnly = false): void {
  const state = useGenerationCanvasStore.getState()
  const target = state.nodes.find(node => node.id === targetId)
  if (!target) return
  const cleaned = withoutUpload(target, url)
  if (cleaned !== target) state.updateNode(targetId, { meta: cleaned.meta })
  for (const edge of sourceEdges(targetId, url, state.nodes, state.edges)) {
    if (directEdgesOnly && edge.viaGroupId) continue
    state.disconnectEdge(edge.id)
    const latest = useGenerationCanvasStore.getState()
    const source = latest.nodes.find(node => node.id === edge.source)
    if (source?.meta?.projectReferenceProxy === true && !latest.edges.some(item => item.source === source.id || item.target === source.id)) {
      latest.deleteNode(source.id)
    }
  }
}
