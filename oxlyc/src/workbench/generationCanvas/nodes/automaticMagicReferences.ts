import type { AssetRef } from '../../assets/assetTypes'
import { useProjectCanvasStore } from '../../project/projectCanvasStore'
import { magicBindings, pendingReferenceChoices, restoreMagicReferenceNames, type LostReference, type MagicReferenceBinding } from '../model/magicReferenceBindings'
import { useCanvasComposerPreference } from '../store/canvasComposerPreference'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { applyMagicReferences, uniqueLocalReference } from './applyMagicReferences'
import { disconnectMagicReferenceUrl } from './magicReferenceConnection'
import { buildProjectReferenceCandidates, findMagicReferenceIntents } from './magicReferenceLinks'
import type { SceneCharacterLooks } from '../../project/videoAssetCatalog'
import { sceneBlockingChoices } from './referenceFileChoices'

/** One pass for the canvas, including unselected or off-screen video nodes. Never opens a picker. */
export function reconcileCanvasMagicReferences(files: readonly AssetRef[], filesLoaded: boolean, directoryChecked = true, sceneLooks?: SceneCharacterLooks): void {
  const store = useGenerationCanvasStore.getState()
  const automatic = useCanvasComposerPreference.getState().automaticReferences
  const project = useProjectCanvasStore.getState()
  let local: ReturnType<typeof buildProjectReferenceCandidates> | undefined
  let fileUrls: Set<string> | undefined
  const sourcesByCanvas = new Map<string, Map<string, string | undefined>>()
  function bindingIsMissing(binding: MagicReferenceBinding): boolean {
    if (binding.canvasId === 'project-assets') {
      if (!filesLoaded) return false
      fileUrls ??= new Set(files.filter(file => file.origin.source === 'project' && file.origin.projectId === project.projectId).map(file => file.renderUrl))
      return !fileUrls.has(binding.url)
    }
    let urls = sourcesByCanvas.get(binding.canvasId)
    if (!urls) {
      const nodes = binding.canvasId === project.activeCanvasId ? store.nodes :
        project.canvases.find(entry => entry.id === binding.canvasId)?.snapshot.nodes ?? []
      urls = new Map(nodes.map(node => [node.id, node.result?.url]))
      sourcesByCanvas.set(binding.canvasId, urls)
    }
    return urls.get(binding.nodeId) !== binding.url
  }

  for (const target of store.nodes) {
    if (target.kind !== 'video') continue
    const bindings = magicBindings(target)
    const canLink = automatic && !target.locked
    if (!bindings.length && (!canLink || !target.prompt?.includes('@'))) continue
    let node = target
    const lost = new Map<string, LostReference>()
    for (const binding of bindings) {
      if (bindingIsMissing(binding)) lost.set(binding.url, { name: binding.name })
    }
    if (lost.size) {
      for (const url of lost.keys()) disconnectMagicReferenceUrl(target.id, url)
      const live = useGenerationCanvasStore.getState().nodes.find(node => node.id === target.id)
      if (!live) continue
      node = restoreMagicReferenceNames(live, lost, store.nodes)
      store.updateNode(target.id, { prompt: node.prompt, meta: node.meta }, { undo: false })
    }
    // Resolved @[asset:…] markers need binding maintenance only. Build the local list once for all remaining prompts.
    if (!canLink || !node.prompt || !/@(?!\[asset:)/.test(node.prompt)) continue
    local ??= buildProjectReferenceCandidates({ activeCanvasId: project.activeCanvasId, currentNodes: store.nodes,
      canvases: project.canvases, currentCanvasOnly: true, targetNodeId: '',
      projectAssets: files.flatMap(file => file.dramaAsset && file.origin.source === 'project' && file.origin.projectId === project.projectId
        ? [{ id: file.id, name: file.name, url: file.renderUrl, kind: file.kind, dramaAsset: file.dramaAsset }] : []) })
    const candidates = node.result?.url ? local.filter(row => row.nodeId !== node.id) : local
    const intents = findMagicReferenceIntents(node.prompt, candidates, [], node.meta?.videoAssetBindings, sceneLooks)
    const pending = pendingReferenceChoices(node)
    const matches = intents.flatMap(intent => {
      if (intent.structured) return []
      const candidate = uniqueLocalReference({ ...intent, candidates: sceneBlockingChoices(intent) })
      if (!candidate || (candidate.node.meta?.dramaAssetId && !directoryChecked) ||
        pending.some(choice => choice.name === intent.name && ('mediaKind' in choice
          ? choice.mediaKind === candidate.assetKind : choice.nodeId === candidate.nodeId && choice.url === candidate.url))) return []
      return [{ ...intent, candidates: [candidate] }]
    })
    if (matches.length) applyMagicReferences(node.id, matches)
  }
}
