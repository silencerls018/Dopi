import i18n from '../../i18n'
import { assetReferenceTagRegex, isVideoVoiceReference, videoAssetReferenceRange } from '../../../electron/shared/assetReferenceName'
import { dramaVideoAssetDirectory, type DramaVideoAsset } from '../../../electron/shared/drama/videoAssetDirectory'
import { isVideoLikeGenerationNodeKind } from '../generationCanvas/model/generationNodeKinds'
import type { GenerationCanvasNode, GenerationCanvasEdge } from '../generationCanvas/model/generationCanvasTypes'
import { isShotNumberedNode } from '../../../electron/shared/canvasNodeDefaults'
import { archetypeForNode } from '../generationCanvas/agent/referenceEdgeCapability'
import { currentArchetypeMode } from '../generationCanvas/nodes/controls/archetypeMeta'
import { buildProjectReferenceCandidates, findMagicReferenceIntents, type MagicReferenceIntent } from '../generationCanvas/nodes/magicReferenceLinks'
import { manualReferenceIntents } from '../generationCanvas/nodes/manualMagicReferences'
import { resolveReferenceSlots } from '../generationCanvas/runner/referenceSlots'
import type { ProjectGenerationCanvasEntry } from '../project/projectRecordSchema'
import { sceneCharacterLooks } from '../project/videoAssetCatalog'
import type { LibraryDocument } from './librarySession'
export { sceneFinalReferenceChoices, type SceneFinalReferenceChoice } from './sceneFinalReferenceChoices'

export function orderedSceneProductionNodes(nodes: readonly GenerationCanvasNode[]) {
  return nodes.filter(node => !node.meta?.projectReferenceProxy && !node.meta?.classificationMirrorOf
    && !node.meta?.referenceSheet && !node.meta?.storyboardKeyframe && (isShotNumberedNode(node) ||
      ((node.categoryId ?? 'shots') === 'shots' && isVideoLikeGenerationNodeKind(node.kind))))
    .sort((a, b) => (a.shotIndex ?? Infinity) - (b.shotIndex ?? Infinity) ||
      a.position.y - b.position.y || a.position.x - b.position.x || a.id.localeCompare(b.id))
}

/** Only delivery metadata is authoritative. A free-text title or a canvas position is not a segment id. */
export function crewSceneUnitNumber(node: GenerationCanvasNode): number | undefined {
  const meta = node.meta
  if (!isVideoLikeGenerationNodeKind(node.kind) || meta?.crewSuperseded || typeof meta?.crewItemId !== 'string' ||
    !(typeof meta.crewRunId === 'string' && meta.crewRunId || typeof meta.crewKey === 'string' && meta.crewKey)) return
  const match = /^unit:unit-(\d+)$/.exec(meta.crewItemId)
  const value = Number(match?.[1])
  return value > 0 && Number.isSafeInteger(value) ? value : undefined
}

/** Display-only order. Review and export still use orderedSceneProductionNodes and their own take order. */
export function sceneProductionLists(nodes: readonly GenerationCanvasNode[]) {
  const groups = new Map<string, { node: GenerationCanvasNode; number: number }[]>()
  const images: GenerationCanvasNode[] = [], otherVideos: GenerationCanvasNode[] = []
  for (const node of orderedSceneProductionNodes(nodes)) {
    const number = crewSceneUnitNumber(node)
    if (number !== undefined) {
      const key = JSON.stringify([node.meta?.crewRunId, node.meta?.crewKey, node.meta?.crewSceneId])
      const group = groups.get(key) ?? []
      group.push({ node, number })
      groups.set(key, group)
    } else if (isVideoLikeGenerationNodeKind(node.kind) || node.result?.type === 'video' || node.history?.some(result => result.type === 'video')) {
      otherVideos.push(node)
    } else images.push(node)
  }
  const videos = [...groups.values()].flatMap(group => group.sort((a, b) => a.number - b.number).map(item => item.node))
  return { videos: videos.concat(otherVideos), images }
}

export function sceneShotOutput(node: GenerationCanvasNode) {
  if (node.result?.downloadStatus === 'failed') return i18n.t('runtime.sceneProduction.recoverFile')
  if (node.result?.url) return node.result.type === 'video' ? i18n.t('runtime.sceneProduction.hasVideo') : node.result.type === 'image' ? i18n.t('runtime.sceneProduction.hasImage') : i18n.t('runtime.sceneProduction.hasOutput')
  return i18n.t('runtime.sceneProduction.noOutput')
}

/** Unknown authored tags also need a row when the library has no matching media yet. */
function addMissingMentions(prompt: string, intents: MagicReferenceIntent[], cards: DramaVideoAsset[]) {
  const occupied = intents.flatMap(intent => intent.occurrences)
  const range = videoAssetReferenceRange(prompt) ?? { start: 0, end: prompt.length }
  const missing = new Map<string, MagicReferenceIntent>()
  // Unrendered cards have no candidate file. Parse their full names with the canvas mention grammar.
  const unpublished = cards.filter(card => !card.imageUrl).flatMap(card => [card.name, ...card.aliases].map(name => ({ id: card.id, name })))
  for (const intent of findMagicReferenceIntents(prompt, [], [], unpublished)) {
    const occurrences = intent.occurrences.filter(o => !occupied.some(a => a.start < o.end && o.start < a.end))
    if (!occurrences.length || intent.structured) continue
    missing.set(intent.key, { ...intent, occurrences })
    occupied.push(...occurrences)
  }
  for (const tag of prompt.slice(range.start, range.end).matchAll(assetReferenceTagRegex())) {
    const start = range.start + tag.index!, end = start + tag[0].length
    if (occupied.some(o => o.start < end && start < o.end)) continue
    const name = tag[0].slice(1)
    const prefix = prompt.slice(prompt.lastIndexOf('\n', start - 1) + 1, start)
    const key = (isVideoVoiceReference(prefix, name) ? 'voice:' : 'missing:') + name
    const intent = missing.get(key) ?? { key, name, structured: false, candidates: [], occurrences: [] }
    intent.occurrences.push({ start, end, text: tag[0] })
    missing.set(key, intent)
  }
  return [...intents, ...missing.values()]
}

export function makeShotDirectory(doc: LibraryDocument, projectId: string) {
  const cards = dramaVideoAssetDirectory(doc, projectId)
  const projectAssets = cards.flatMap(card => card.imageUrl ? [{
    id: card.id, name: card.name, kind: 'image' as const, url: card.imageUrl, semanticTag: card.category, dramaAsset: card,
  }] : [])
  return { cards, projectAssets, projectId }
}

export function sceneShotReferences(node: GenerationCanvasNode, nodes: GenerationCanvasNode[], edges: GenerationCanvasEdge[],
  canvas: ProjectGenerationCanvasEntry, canvases: ProjectGenerationCanvasEntry[], sceneId: string, directory: ReturnType<typeof makeShotDirectory>,
  lng = i18n.language) {
  const candidates = buildProjectReferenceCandidates({ projectId: directory.projectId, activeCanvasId: canvas.id, targetNodeId: node.id, currentNodes: nodes,
    canvases, projectAssets: directory.projectAssets, projectAssetsLabel: i18n.t('runtime.sceneProduction.projectAssets', { lng }) })
  const looks = sceneCharacterLooks(directory.cards, canvas.id, sceneId)
  const intents = addMissingMentions(node.prompt || '', manualReferenceIntents(node, nodes, edges, candidates, looks,
    directory.projectId, canvas.id, canvases, 'production'), directory.cards)
  // Name resolution can prefer the published card. A bulk action must still verify independent
  // canvas files with that title. Explicitly scoped versions of the same asset are not conflicts.
  const normalize = (text: string) => text.normalize('NFKC').trim().toLowerCase()
  const mentioned = new Set(intents.filter(intent => !intent.structured && !intent.url).map(intent => normalize(intent.name)))
  const competingImages = candidates.filter(row => row.currentCanvas && row.assetKind === 'image' &&
    mentioned.has(normalize(row.title)) && !looks.otherStates?.get(normalize(row.title))?.has(
      row.publishedCardId || String(row.node.meta?.dramaAssetId || row.node.meta?.assetId)))
  const slots = resolveReferenceSlots(node, nodes, edges)
  const incoming = edges.filter(edge => edge.target === node.id)
  const sources = new Map(nodes.map(n => [n.id, n]))
  const refs = slots.flatMap(slot => slot.fills.map(fill => {
    const source = fill.origin.type === 'edge' ? sources.get(fill.origin.sourceNodeId) : undefined
    return { slot: slot.label, source, url: fill.url, status: fill.status as string }
  }))
  for (const edge of incoming) {
    const source = sources.get(edge.source)
    if (source && !refs.some(ref => ref.source?.id === source.id)) {
      refs.push({ slot: i18n.t('runtime.sceneProduction.canvasLink', { lng }), source, url: source.result?.url || null, status: 'edge' })
    }
  }
  const archetype = archetypeForNode(node)
  const mode = archetype && currentArchetypeMode(archetype, node.meta ?? {})
  // First/last frame inputs require an explicit frame choice, even when stored in image_ref.
  const imageSlot = slots.find(slot => slot.slotKind === 'image_ref')
  const imageReferenceCapacity = imageSlot && mode && mode.intent !== 'firstlast' && mode.intent !== 'single'
    ? imageSlot.max - imageSlot.fills.length : 0
  return { candidates, intents, refs, competingImages, otherStates: looks.otherStates, requiredSlots: slots.filter(s => s.fills.length < s.min),
    supportsImageReferences: slots.some(slot => slot.accept.includes('image')), imageReferenceCapacity,
    connected: new Set(refs.filter(r => r.status === 'resolved').map(r => r.url)) }
}

export function cardForSceneReference(cards: DramaVideoAsset[], url: string | null, source?: GenerationCanvasNode) {
  if (!url) return
  const matches = cards.filter(card => card.imageUrl === url)
  const id = source?.meta?.dramaImageVersionId || source?.meta?.dramaAssetId
  return matches.find(card => id && (card.id === id || card.imageVersionId === id)) ?? (matches.length === 1 ? matches[0] : undefined)
}

export function sceneShotVersionAlternatives(model: ReturnType<typeof sceneShotReferences>, cards: DramaVideoAsset[], currentUrl: string) {
  const inputs = model.refs.filter(ref => ref.url === currentUrl && ref.status === 'resolved')
  if (inputs.length !== 1) return []
  const current = cardForSceneReference(cards, currentUrl, inputs[0].source)
  if (!current) return []
  const family = current.sourceAssetId || current.id
  const versions = cards.filter(card => (card.sourceAssetId || card.id) === family && card.imageUrl && card.imageUrl !== currentUrl)
  const seen = new Set<string>()
  return model.candidates.filter(row => {
    if (seen.has(row.url) || !versions.some(card => card.imageUrl === row.url && card.id === row.node.meta?.dramaAssetId)) return false
    seen.add(row.url)
    return true
  })
}
