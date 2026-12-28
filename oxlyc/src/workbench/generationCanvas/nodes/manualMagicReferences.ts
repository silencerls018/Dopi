import type { GenerationCanvasEdge, GenerationCanvasNode } from '../model/generationCanvasTypes'
import { isVideoLikeGenerationNodeKind } from '../model/generationNodeKinds'
import { magicBindings } from '../model/magicReferenceBindings'
import { choicesForReferenceUrl, findMagicReferenceIntents, pendingCanvasReferenceNames, type MagicReferenceIntent, type ProjectReferenceCandidate } from './magicReferenceLinks'
import { referenceSourceLookup } from './magicReferenceSources'
import type { ProjectGenerationCanvasEntry } from '../../project/projectRecordSchema'
import { currentMentionReferences } from './mentionCandidates'
import type { SceneCharacterLooks } from '../../project/videoAssetCatalog'
import { canvasLibraryImageChoices, currentCanvasImageChoices, isBlockingReference, isPinnedCardVersion, referenceFileChoices, verifiedReferenceIntent } from './referenceFileChoices'
import { shotDiagramSources } from './shotDiagramSources'
import { explicitShotDiagramReferenceUrls, shotBlockingMentionRows } from '../../../../electron/shared/shotBlockingMentions'
import { parseDramaCardReference } from '../../../../electron/shared/drama/cardReference'
import { preferCategory } from '../../assets/categorySource'
import { isolatedImageUpload, videoImageRelinker } from './videoImageRelink'

/** Only the explicit picker may broaden a bare role to approved looks from other scenes. */
function withRoleChoices(intent: MagicReferenceIntent, looks: SceneCharacterLooks, images: ProjectReferenceCandidate[],
  bindings: GenerationCanvasNode['meta']) {
  if (intent.legacyCard || intent.key.startsWith('voice:') || isBlockingReference(intent.name) ||
    /^分镜(?:图)?$/u.test(intent.name) || intent.localMediaPending || intent.pinnedFile) return intent
  const name = intent.name.normalize('NFKC').trim().toLowerCase()
  const scope = looks.scopedRoles?.get(name)
  if (!scope) return intent
  const saved = bindings?.videoAssetBindings
  if (intent.structured && (!intent.candidates.some(row => row.assetKind === 'image' && row.url === intent.url) ||
    Array.isArray(saved) && saved.some(row => row?.imageUrl === intent.url &&
      typeof row.id === 'string' && isPinnedCardVersion(row.id, images)))) return intent
  const finals = new Map(looks.libraryByName?.get(name)?.flatMap(card =>
    card.category === 'character' && card.finalImageUrl && card.imageUrl === card.finalImageUrl &&
      card.roleNames?.some(role => role.normalize('NFKC').trim().toLowerCase() === name) ? [[card.id, card] as const] : []))
  const candidates: ProjectReferenceCandidate[] = []
  for (const row of images) {
    if (!row.approvedBaseCardId) continue
    const card = finals.get(row.approvedBaseCardId)
    if (!card || card.finalImageUrl !== row.url) continue
    const current = scope.has(card.id)
    candidates.push({ ...row, roleLook: { sceneIds: card.sceneIds, current, recommended: current && scope.size === 1 } })
  }
  if (!candidates.length) return intent
  // Keep any existing wire available alongside the approved alternatives. Never choose a lone
  // out-of-scene file just because it was the only thumbnail to load.
  const recommended = candidates.some(row => row.roleLook?.recommended)
  const existing = intent.candidates.filter(row => !row.approvedBaseCardId || !finals.has(row.approvedBaseCardId))
  return { ...intent, sceneLook: recommended ? 'unique' as const : 'choose' as const, candidates: [...candidates, ...existing] }
}

/** A button click can correct a typed mention, a saved chip, or an edge the user drew by hand. */
export function manualReferenceIntents(target: GenerationCanvasNode, nodes: GenerationCanvasNode[], edges: GenerationCanvasEdge[], candidates: ProjectReferenceCandidate[], sceneLooks?: SceneCharacterLooks, projectId?: string,
  activeCanvasId?: string, canvases: readonly ProjectGenerationCanvasEntry[] = [], mode: 'manual' | 'production' = 'manual') {
  if (activeCanvasId) target = referenceSourceLookup(activeCanvasId, nodes, canvases).clean(target)
  const bindings = magicBindings(target)
  const diagramUrls = target.kind==='video' ? shotDiagramSources('',nodes).urls : undefined
  if (diagramUrls?.size) {
    const missing = new Set(explicitShotDiagramReferenceUrls(target.prompt ?? '',[...diagramUrls])
      .filter(url=>!candidates.some(candidate=>candidate.url===url)))
    // Search historical files only for explicit mentions. An unqualified name still offers current results.
    if (missing.size) candidates = [...candidates,...candidates.flatMap(candidate=>
      !candidate.currentCanvas || !diagramUrls.has(candidate.url) ? [] : (candidate.node.history || []).flatMap(result=>
        result.type==='image' && result.url && missing.has(result.url)
          ? [{...candidate,url:result.url,key:candidate.key+':'+result.id,node:{...candidate.node,result}}] : []))]
  }
  const inputs = new Set(edges.filter(edge => edge.target === target.id).map(edge => edge.source))
  const connected = new Map<string, ProjectReferenceCandidate>()
  const references = currentMentionReferences(target, nodes, edges)
  for (const { url } of references) {
    const sameFile = candidates.filter(row => row.url === url)
    const binding = bindings.find(item => item.url === url)
    const source = sameFile.find(row => row.currentCanvas && inputs.has(row.nodeId))
      || sameFile.find(row => row.canvasId === binding?.canvasId && row.nodeId === binding.nodeId)
      || sameFile[0]
    if (source) connected.set(url, source)
  }
  const sources = [...connected.values()]
  // Shot drafts also store the role tag next to the physical file, even before a wire exists.
  const videoBindings = target.meta?.videoAssetBindings
  const savedNames = Array.isArray(videoBindings) ? videoBindings.flatMap(row =>
    typeof row?.imageUrl === 'string' && typeof row?.tag === 'string' && row.tag ?
      [{ url: row.imageUrl, name: row.tag, canvasId: row.canvasId ?? '', nodeId: row.nodeId ?? '' }] : []) : []
  const names = [...bindings, ...savedNames, ...sources.map(row => ({ canvasId: row.canvasId, nodeId: row.nodeId, url: row.url, name: row.title }))]
  const pendingNames = pendingCanvasReferenceNames(nodes)
  const parsed = findMagicReferenceIntents(target.prompt || '', candidates, names, videoBindings, sceneLooks, projectId, target.kind,
    { names: pendingNames, targetId: target.id, inputs })
  const imageSources = candidates.filter(row => !diagramUrls?.has(row.url))
  const relink = mode === 'manual' && target.kind === 'video' && videoImageRelinker(target, imageSources, sceneLooks,
    activeCanvasId, canvases.find(canvas => canvas.id === activeCanvasId)?.name)
  const intents = relink ? parsed.flatMap(relink.restoreCaptions) : parsed
  const chips = new Set(intents.flatMap(intent => intent.url ? [intent.url] : []))
  const competing = new Set<string>()
  // Physical chips are user-visible choices. Old smart links could import a project
  // file under the role's name. Offer the real final without silently rewiring them.
  function offerApprovedReplacement(intent: (typeof intents)[number]) {
    if (target.kind !== 'video' || !intent.structured || !intent.url || !projectId || intent.legacyCard ||
      !intent.name || isBlockingReference(intent.name) || diagramUrls?.has(intent.url)) return
    const source = connected.get(intent.url)
    if (!source?.currentCanvas || !inputs.has(source.nodeId) || source.assetKind !== 'image') return
    const bound = bindings.find(row => row.url === intent.url && row.nodeId === source.nodeId && row.canvasId === source.canvasId)
    if (!bound) return
    const group = sceneLooks?.libraryByName?.get(intent.name.trim().normalize('NFKC').toLowerCase())
    if (!group) return
    const scope = sceneLooks?.get(intent.name)
    const finals = group.filter(card => card.imageUrl && card.finalImageUrl === card.imageUrl && (!scope || scope.has(card.id)))
    if (!finals.length) return
    if (finals.some(card => card.imageUrl === intent.url)) {
      // Once linked to a final, another click must not bring back the rejected raw copy.
      intent.candidates = intent.candidates.filter(row => row.url === intent.url ||
        finals.some(card => card.id === row.approvedBaseCardId && card.imageUrl === row.url))
    } else {
      if (bound.referencePolicy || source.node.kind !== 'asset' || source.node.categoryId !== 'shots' ||
        !source.node.result?.id?.startsWith(projectId + ':') || !Array.isArray(videoBindings) ||
        !videoBindings.some(row => row?.imageUrl === intent.url && row.id === 'node:' + source.canvasId + ':' + source.nodeId &&
          !row.referencePolicy && !row.imageVersionId && !row.replacesCardId)) return
      const approved = imageSources.filter(row => finals.some(card => card.id === row.approvedBaseCardId && card.imageUrl === row.url))
      if (!approved.length) return
      intent.candidates = approved
      intent.offerApprovedReplacement = true
    }
    competing.add(intent.key)
    return true
  }
  function offerLibraryAndCanvas(intent: (typeof intents)[number]) {
    if (!isVideoLikeGenerationNodeKind(target.kind) || intent.url && diagramUrls?.has(intent.url)) return
    const choices = canvasLibraryImageChoices(intent, imageSources, sceneLooks, videoBindings, projectId)
    if (!choices) return
    if (!intent.structured && intent.pinnedFile) {
      const previous = referenceFileChoices(intent)
      if (previous.length === 1 && !chips.has(previous[0].url)) intent.url = previous[0].url
    }
    intent.candidates = choices.map(choice => {
      const wired = connected.get(choice.url)
      return wired?.currentCanvas && inputs.has(wired.nodeId) &&
        !(choice.currentCanvas && preferCategory(choice.node, wired.node) < 0) ? wired : choice
    })
    if (intent.legacyCard) intent.localCardReplacement = true
    competing.add(intent.key)
    return true
  }
  for (const intent of intents) {
    if (relink && !diagramUrls?.has(intent.url ?? '') && relink.offerReplacement(intent)) { competing.add(intent.key); continue }
    if (offerApprovedReplacement(intent)) continue
    if (offerLibraryAndCanvas(intent)) continue
    const card = intent.legacyCard && parseDramaCardReference(intent.url || '')
    if (card && !intent.pinnedFile && isVideoLikeGenerationNodeKind(target.kind) && card.projectId === projectId
      && !isPinnedCardVersion(card.assetId, candidates) && !isBlockingReference(card.name) && !/^分镜(?:图)?$/u.test(card.name)) {
      const local = currentCanvasImageChoices(card.name, imageSources)
      if (local.length) {
        intent.candidates = local
        intent.localCardReplacement = true
      } else if (!intent.templateSource && pendingNames.get(card.name.normalize('NFKC').trim().toLowerCase())?.some(row => row.kind === 'image' && row.id !== target.id)) {
        intent.candidates = []
        intent.localMediaPending = true
      }
    } else if (intent.structured && intent.url && diagramUrls?.has(intent.url)) {
      // A saved result stays pinned even if the same drawing node now has a different main image.
      intent.candidates = intent.candidates.filter(row => row.url === intent.url)
    } else if (target.kind === 'video' && !intent.structured && isBlockingReference(intent.name) && intent.candidates.length) {
      // A plain name can also match an extracted tail frame or an unrelated
      // image. Only an assigned drawing may bypass the explicit file picker.
      const own = new Set(shotBlockingMentionRows(target,nodes).map(row=>row.url))
      const related = intent.candidates.filter(row=>own.has(row.url))
      if (related.length) intent.candidates=related
      else intent.sceneLook='choose'
    }
  }
  const represented = new Set(chips)
  for (const intent of intents) {
    if (!intent.structured) {
      const matches = sources.filter(row => !chips.has(row.url) && intent.candidates.some(candidate => candidate.key === row.key))
      if (matches.length === 1) intent.url = matches[0].url
    }
    if (intent.url) {
      intent.connectedKey = connected.get(intent.url)?.key
      represented.add(intent.url)
    }
  }
  for (const [url, row] of connected) {
    if (represented.has(url)) continue
    const intent: MagicReferenceIntent = { ...choicesForReferenceUrl(url, candidates, names), key: 'edge:' + url, url, structured: true,
      occurrences: [], connectedKey: row.key }
    const version = row.sourceAssetId
    const ref = references.find(item => item.kind === 'image' && item.url === url)
    // A pre-fix project may no longer have a binding for the extra upload. Offer removal only on a click.
    if (mode === 'manual' && version && ref && !bindings.some(item => item.url === url) &&
      intents.some(item => item.structured && item.occurrences.length && item.url && connected.has(item.url) &&
        item.candidates.some(file => file.url === item.url && file.approvedBaseCardId === version)) &&
      isolatedImageUpload(target, url, nodes, edges)) {
      intent.extraVersion = { cardId: version, index: ref.index }
      intent.candidates = [row]
      competing.add(intent.key)
    } else if (relink && relink.offerReplacement(intent)) competing.add(intent.key)
    else offerLibraryAndCanvas(intent)
    intents.push(intent)
  }
  // Existing chips stay pinned. On a manual smart-link click, offer the current scene's working image.
  for (const intent of intents) {
    if (competing.has(intent.key) || !intent.structured || !intent.url || intent.legacyCard || isBlockingReference(intent.name) || diagramUrls?.has(intent.url)) continue
    const pinned = intent.candidates.filter(row => row.url === intent.url)
    if (!pinned.some(row => row.assetKind === 'image')) continue
    if (Array.isArray(videoBindings) && videoBindings.some(row => row?.imageUrl === intent.url &&
      typeof row.id === 'string' && isPinnedCardVersion(row.id, candidates))) {
      intent.candidates = pinned
      continue
    }
    const local = currentCanvasImageChoices(intent.name, imageSources, intent.connectedKey)
    if (local.length) {
      intent.candidates = [...pinned, ...local]
      continue
    }
    const ids = sceneLooks?.get(intent.name)
    if (!ids?.size) continue
    const looks = candidates.filter(row => row.assetKind === 'image' && ids.has(String(row.node.meta?.dramaAssetId || row.node.meta?.assetId)))
    if (looks.length) intent.candidates = [...pinned, ...looks]
  }
  return intents.map(intent => verifiedReferenceIntent(mode === 'manual' && target.kind === 'video' && sceneLooks?.scopedRoles &&
    !(intent.url && diagramUrls?.has(intent.url)) ? withRoleChoices(intent, sceneLooks, imageSources, target.meta) : intent))
}
