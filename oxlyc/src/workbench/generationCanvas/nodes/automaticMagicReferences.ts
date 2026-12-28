import type { AssetRef } from '../../assets/assetTypes'
import { useProjectCanvasStore } from '../../project/projectCanvasStore'
import { magicBindings, pendingReferenceChoices, restoreMagicReferenceNames, type LostReference, type MagicReferenceBinding } from '../model/magicReferenceBindings'
import { useCanvasComposerPreference } from '../store/canvasComposerPreference'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { applyMagicReferences, uniqueLocalReference } from './applyMagicReferences'
import { disconnectMagicReferenceUrl } from './magicReferenceConnection'
import { buildProjectReferenceCandidates, findMagicReferenceIntents, isDefaultImageName, pendingCanvasReferenceNames } from './magicReferenceLinks'
import { referenceSourceLookup } from './magicReferenceSources'
import type { SceneCharacterLooks } from '../../project/videoAssetCatalog'
import { canvasLibraryImageChoices, currentCanvasImageChoices, distinctReferenceFiles, isBlockingReference, isPinnedCardVersion, sceneBlockingChoices } from './referenceFileChoices'
import { parseDramaCardReference } from '../../../../electron/shared/drama/cardReference'
import { hasVideoCardMentions } from '../../../../electron/shared/drama/videoCardSubmission'
import { currentMentionReferences } from './mentionCandidates'
import { shotDiagramSources } from './shotDiagramSources'
import { shotBlockingMentionRows } from '../../../../electron/shared/shotBlockingMentions'
import { videoReferenceListRanges } from '../../../../electron/shared/drama/sceneAnchorReference'

/** One pass for the canvas, including unselected or off-screen video nodes. Never opens a picker. */
export function reconcileCanvasMagicReferences(files: readonly AssetRef[], filesLoaded: boolean, directoryChecked = true, sceneLooks?: SceneCharacterLooks,
  copies?: ReadonlyMap<string, string>) {
  const compare = new Set<string>()
  const store = useGenerationCanvasStore.getState()
  const automatic = useCanvasComposerPreference.getState().automaticReferences
  const project = useProjectCanvasStore.getState()
  const diagrams = shotDiagramSources(project.activeCanvasId, store.nodes, project.canvases)
  let projectCandidates: ReturnType<typeof buildProjectReferenceCandidates> | undefined
  let pendingNames: ReturnType<typeof pendingCanvasReferenceNames> | undefined
  let fileUrls: Set<string> | undefined
  const sources = referenceSourceLookup(project.activeCanvasId, store.nodes, project.canvases, diagrams.urls)
  function bindingIsMissing(binding: MagicReferenceBinding): boolean {
    if (binding.canvasId === 'project-assets') {
      if (!filesLoaded) return false
      fileUrls ??= new Set(files.filter(file => file.origin.source === 'project' && file.origin.projectId === project.projectId).map(file => file.renderUrl))
      return !fileUrls.has(binding.url)
    }
    return binding.canvasId === project.activeCanvasId && sources.get(binding)?.result?.url !== binding.url
  }

  for (const target of store.nodes) {
    if (target.kind !== 'video' || target.locked || ['queued', 'running', 'recoverable'].includes(target.status ?? '')) continue
    if (!directoryChecked) continue
    // Earlier canvases kept a deleted source's physical-file pin alongside the restored @name.
    let node = sources.clean(target)
    if (node !== target) store.updateNode(node.id, { prompt: node.prompt, meta: node.meta }, { undo: false })
    const bindings = magicBindings(node)
    const canLink = automatic && !target.locked
    if (!bindings.length && (!canLink || !node.prompt?.includes('@'))) continue
    const lost = new Map<string, LostReference>()
    for (const binding of bindings) {
      if (diagrams.urls.has(binding.url) || !bindingIsMissing(binding)) continue
      lost.set(binding.url, { name: binding.name })
    }
    if (lost.size) {
      for (const url of lost.keys()) disconnectMagicReferenceUrl(target.id, url)
      const live = useGenerationCanvasStore.getState().nodes.find(node => node.id === target.id)
      if (!live) continue
      node = restoreMagicReferenceNames(live, lost, store.nodes)
      store.updateNode(target.id, { prompt: node.prompt, meta: node.meta }, { undo: false })
    }
    // Build the project directory once for every target that needs name resolution.
    if (!canLink || !node.prompt) continue
    const legacy = hasVideoCardMentions(node.prompt)
    const savedSources = Array.isArray(node.meta?.videoAssetBindings) ? node.meta.videoAssetBindings : []
    const pinnedSources = savedSources.filter(source => source?.canvasId === project.activeCanvasId &&
      typeof source.nodeId === 'string' && typeof source.imageUrl === 'string' &&
      !bindings.some(binding => binding.url === source.imageUrl && binding.nodeId === source.nodeId))
    if (!legacy && !pinnedSources.length && !/@(?!\[asset:)/.test(node.prompt)) continue
    projectCandidates ??= buildProjectReferenceCandidates({ projectId: project.projectId, activeCanvasId: project.activeCanvasId, currentNodes: store.nodes,
      canvases: project.canvases, targetNodeId: '', shotDiagrams: diagrams,
      projectAssets: files.flatMap(file => file.dramaAsset && file.origin.source === 'project' && file.origin.projectId === project.projectId
        ? [{ id: file.id, name: file.name, url: file.renderUrl, kind: file.kind, dramaAsset: file.dramaAsset }] : []) })
    const candidates = node.result?.url ? projectCandidates.filter(row => !row.currentCanvas || row.nodeId !== node.id) : projectCandidates
    pendingNames ??= pendingCanvasReferenceNames(store.nodes)
    const inputs = new Set(store.edges.filter(edge => edge.target === node.id).map(edge => edge.source))
    const attached = legacy || inputs.size ? new Set(currentMentionReferences(node, store.nodes, store.edges).map(ref => ref.url)) : undefined
    const connected = candidates.filter(row => row.currentCanvas && inputs.has(row.nodeId) && attached?.has(row.url))
    const names = connected.map(({ canvasId, nodeId, url, title }) => ({ canvasId, nodeId, url, name: title }))
    const intents = findMagicReferenceIntents(node.prompt, candidates, names, node.meta?.videoAssetBindings, sceneLooks, project.projectId,
      node.kind, { names: pendingNames, targetId: node.id, inputs })
    // Leave mixed saved prompts intact when some fixed files are not attached.
    // Submission can then place them all in the original order without displacing another edge.
    const deferCards = legacy && attached && intents.some(intent => intent.structured && !intent.legacyCard && !attached.has(intent.url!))
    const pending = pendingReferenceChoices(node)
    const sections = videoReferenceListRanges(node.prompt)
    const inReferenceList = (occurrence: { start: number; end: number }) =>
      sections.some(section => occurrence.start >= section.start && occurrence.end <= section.end)
    const materialCandidates = diagrams.urls.size ? candidates.filter(row => !diagrams.urls.has(row.url)) : candidates
    let ownUrls:Set<string> | undefined
    const belongsToShot = (url:string) => (ownUrls ??= new Set(shotBlockingMentionRows(node,store.nodes).map(row=>row.url))).has(url)
    const matches = intents.flatMap(intent => {
      // A lost file can return as "@图片". The remaining unnamed output may be a different prop.
      if (!intent.structured && !intent.libraryName && isDefaultImageName(intent.name)) return []
      if (intent.templateSource && pending.some(choice => intent.templateSource!.names.includes(choice.name) &&
        ('mediaKind' in choice ? choice.mediaKind === 'image' : choice.url === intent.candidates[0]?.url))) return []
      const card = intent.legacyCard && parseDramaCardReference(intent.url ?? '')
      const logical = card && !intent.pinnedFile && card.projectId === project.projectId && !isPinnedCardVersion(card.assetId, candidates) &&
        !isBlockingReference(card.name) && !/^分镜(?:图)?$/u.test(card.name)
      const distinct = (rows: typeof candidates) => {
        if (rows.length < 2 || rows.some(row => row.assetKind !== 'image')) return rows
        if (!copies) for (const row of rows) compare.add(row.url)
        const linked = rows.filter(row => connected.includes(row))
        return distinctReferenceFiles(rows, linked.length === 1 ? linked[0].key : undefined, intent.url, copies)
      }
      const competing = (!intent.structured || logical) &&
        canvasLibraryImageChoices(intent, materialCandidates, sceneLooks, node.meta?.videoAssetBindings, project.projectId)
      if (competing && distinct(competing).length > 1) {
        // A single existing wire disambiguates a fresh name. Do not override a saved file or version.
        const attached = competing.filter(row => connected.includes(row))
        if (intent.structured || intent.pinnedFile || attached.length !== 1 || !intent.candidates.includes(attached[0])) return []
      }
      const localCard = logical ? distinct(currentCanvasImageChoices(intent.name, materialCandidates)) : []
      if (logical && !intent.templateSource && !localCard.length && pendingNames?.get(intent.name.normalize('NFKC').trim().toLowerCase())?.some(row =>
        row.id !== target.id && row.kind === 'image')) return []
      if (localCard.length > 1 || (intent.legacyCard && deferCards && !localCard.length && !intent.pinnedFile)) return []
      // Older extracted video frames were named "站位". A template label alone
      // cannot turn one of those files into the drawing for this shot.
      const blocking = isBlockingReference(intent.name)
      let choices = (localCard.length ? localCard : sceneBlockingChoices(intent)).filter(row => {
        if (blocking && !intent.structured && !belongsToShot(row.url)) return false
        return !diagrams.urls.has(row.url) || (intent.occurrences.every(inReferenceList) && (!blocking || belongsToShot(row.url)))
      })
      if (intent.structured && !intent.legacyCard) {
        if (!intent.occurrences.every(inReferenceList)) return []
        choices = choices.filter(row => row.currentCanvas && row.url === intent.url &&
          pinnedSources.some(source => source.imageUrl === row.url && source.nodeId === row.nodeId))
        if (choices.length !== 1) return []
      }
      const needsSelection = (row: { nodeId: string; url: string }) => pending.some(choice => choice.name === intent.name &&
        'nodeId' in choice && choice.nodeId === row.nodeId && choice.url === row.url)
      if (!intent.structured) {
        const removedKinds = pending.flatMap(choice => choice.name === intent.name && 'mediaKind' in choice &&
          (!intent.key.startsWith('voice:') || choice.mediaKind === 'audio') ? [choice.mediaKind] : [])
        if (removedKinds.length) choices = choices.filter(row => row.currentCanvas && removedKinds.includes(row.assetKind) &&
          row.title.normalize('NFKC').trim().toLowerCase() === intent.name.normalize('NFKC').trim().toLowerCase() &&
          !needsSelection(row))
      }
      if (!intent.structured && !isBlockingReference(intent.name) && intent.sceneLook !== 'choose') choices = distinct(choices)
      const linked = choices.filter(row => connected.includes(row))
      const candidate = uniqueLocalReference({ ...intent, candidates: choices, connectedKey: linked.length === 1 ? linked[0].key : undefined })
      if (!candidate || needsSelection(candidate)) return []
      // A stale imported template or local title can bypass the library resolver. Preserve a deliberate
      // connection or an explicit version, but never fill a bare role with an unrelated scene's image.
      if (!intent.structured && !intent.pinnedFile && !connected.includes(candidate) && candidate.assetKind === 'image') {
        const role = sceneLooks?.scopedRoles?.get(intent.name.normalize('NFKC').trim().toLowerCase())
        if (role && (role.size !== 1 || !candidate.approvedBaseCardId || !role.has(candidate.approvedBaseCardId))) return []
      }
      return [{ ...intent, ...(localCard.length && { localCardReplacement: true }), candidates: [candidate] }]
    })
    if (matches.length) {
      // Undo a replacement by undoing the deletion or rename that triggered it.
      const replacement = matches.some(intent => !intent.structured && pending.some(choice =>
        choice.name === intent.name && 'mediaKind' in choice && choice.mediaKind === intent.candidates[0].assetKind))
      applyMagicReferences(node.id, matches, { undo: !replacement, automatic: true })
    }
  }
  return compare
}
