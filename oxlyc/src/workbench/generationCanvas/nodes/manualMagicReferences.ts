import type { GenerationCanvasEdge, GenerationCanvasNode } from '../model/generationCanvasTypes'
import { magicBindings } from '../model/magicReferenceBindings'
import { choicesForReferenceUrl, findMagicReferenceIntents, type ProjectReferenceCandidate } from './magicReferenceLinks'
import { currentMentionReferences } from './mentionCandidates'
import type { SceneCharacterLooks } from '../../project/videoAssetCatalog'
import { referenceFileChoices } from './referenceFileChoices'

/** A button click can correct a typed mention, a saved chip, or an edge the user drew by hand. */
export function manualReferenceIntents(target: GenerationCanvasNode, nodes: GenerationCanvasNode[], edges: GenerationCanvasEdge[], candidates: ProjectReferenceCandidate[], sceneLooks?: SceneCharacterLooks) {
  const bindings = magicBindings(target)
  const inputs = new Set(edges.filter(edge => edge.target === target.id).map(edge => edge.source))
  const connected = new Map<string, ProjectReferenceCandidate>()
  for (const { url } of currentMentionReferences(target, nodes, edges)) {
    const sameFile = candidates.filter(row => row.url === url)
    const binding = bindings.find(item => item.url === url)
    const source = sameFile.find(row => row.currentCanvas && inputs.has(row.nodeId))
      || sameFile.find(row => row.canvasId === binding?.canvasId && row.nodeId === binding.nodeId)
      || sameFile[0]
    if (source) connected.set(url, source)
  }
  const sources = [...connected.values()]
  const names = [...bindings, ...sources.map(row => ({ canvasId: row.canvasId, nodeId: row.nodeId, url: row.url, name: row.title }))]
  const intents = findMagicReferenceIntents(target.prompt || '', candidates, names, target.meta?.videoAssetBindings, sceneLooks)
  const chips = new Set(intents.flatMap(intent => intent.url ? [intent.url] : []))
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
    intents.push({ ...choicesForReferenceUrl(url, candidates, names), key: 'edge:' + url, url, structured: true,
      occurrences: [], connectedKey: row.key })
  }
  // Existing chips stay pinned. On a manual smart-link click, offer the current scene's working image.
  for (const intent of intents) {
    if (!intent.structured || !intent.url) continue
    const ids = sceneLooks?.get(intent.name)
    if (!ids?.size || !intent.candidates.some(row => row.url === intent.url && row.assetKind === 'image')) continue
    const looks = candidates.filter(row => row.assetKind === 'image' && ids.has(String(row.node.meta?.dramaAssetId || row.node.meta?.assetId)))
    if (looks.length && !looks.some(row => row.url === intent.url)) intent.candidates = looks
  }
  return intents.map(intent => ({ ...intent, candidates: referenceFileChoices(intent) }))
}
