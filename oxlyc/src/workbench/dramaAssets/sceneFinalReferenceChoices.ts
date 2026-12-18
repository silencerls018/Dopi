import { referenceFileKey, isBlockingReference } from '../../../electron/shared/drama/canvasCardImage'
import type { DramaVideoAsset } from '../../../electron/shared/drama/videoAssetDirectory'
import { validateReferenceEdge } from '../generationCanvas/agent/referenceEdgeCapability'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { magicBindings, pendingReferenceChoices } from '../generationCanvas/model/magicReferenceBindings'
import { asUrl } from '../generationCanvas/runner/referenceUrl'
import type { sceneShotReferences } from './sceneProductionShotModel'

type ShotModel = ReturnType<typeof sceneShotReferences>
export type SceneFinalReferenceChoice = { intentKey: string; candidateKey: string; url: string }
export type SameImage = (left: string, right: string) => boolean

const normalize = (name: string) => name.normalize('NFKC').trim().toLowerCase()
const busy = (status?: string) => status === 'queued' || status === 'running' || status === 'recoverable'

/** Only unresolved, unpinned image names are eligible. Choosing a different file is a separate action. */
export function sceneFinalReferenceChoices(node: GenerationCanvasNode, model: ShotModel, cards: readonly DramaVideoAsset[],
  sceneId: string, sameImage?: SameImage): SceneFinalReferenceChoice[] {
  if (!model.imageReferenceCapacity || node.locked || node.meta?.crewSuperseded || busy(node.status) ||
    node.runs?.some(run => busy(run.status)) || node.result?.url || node.history?.some(item => item.url)) return []
  const same = (a: string, b: string) => a === b || referenceFileKey('image', a) === referenceFileKey('image', b) || !!sameImage?.(a, b)
  const local = cards.filter(card => !card.sourceAssetId && card.sceneIds.includes(sceneId))
  const pinned = new Set([...magicBindings(node), ...pendingReferenceChoices(node)].map(binding => normalize(binding.name)))
  const bindings = node.meta?.videoAssetBindings
  // The name parser visits longer names first. Bind image slots in the order the prompt actually mentions them.
  const first = (intent: ShotModel['intents'][number]) => intent.occurrences[0]?.start ?? Infinity
  const options = [...model.intents].sort((a, b) => first(a) - first(b)).flatMap((intent): SceneFinalReferenceChoice[] => {
    if (!intent.occurrences.length || intent.structured || intent.url || intent.connectedKey || intent.localMediaPending ||
      intent.localCardReplacement || intent.pinnedFile || intent.sceneLook === 'choose' || intent.key.startsWith('voice:') ||
      isBlockingReference(intent.name) || /^分镜(?:图)?$/u.test(intent.name)) return []
    const name = normalize(intent.name)
    if (!name || pinned.has(name)) return []
    const matches = local.filter(card => !model.otherStates?.get(name)?.has(card.id) &&
      [card.name, ...card.aliases].some(alias => normalize(alias) === name))
    if (matches.length !== 1) return []
    const [card] = matches
    const url = card.finalImageUrl
    // A card's working image can be provisional, a single unapproved candidate or a different version.
    if (!url || !asUrl(url) || card.imageUrl !== url || intent.followCardId && intent.followCardId !== card.id) return []
    if (model.competingImages.some(row => normalize(row.title) === name && !same(row.url, url))) return []
    const template = intent.templateSource
    if (Array.isArray(bindings) && bindings.some(row => {
      if (template && row?.id === template.id && row.nodeId === template.nodeId && row.canvasId === template.canvasId &&
        !row.imageUrl && !row.referencePolicy && !row.imageVersionId && !row.replacesCardId) return false
      return [row?.name, row?.tag].some(tag => typeof tag === 'string' && normalize(tag) === name) &&
        (row.id !== card.id || row.imageUrl || row.nodeId || row.referencePolicy === 'pinned')
    })) return []
    const final = intent.candidates.find(row => row.approvedBaseCardId === card.id && row.url === url)
    if (!final || final.node.result?.downloadStatus === 'failed' || !validateReferenceEdge(final.node, node, 'reference').ok ||
      intent.candidates.some(row => row.assetKind !== 'image' || !same(row.url, url))) return []
    if (model.refs.some(ref => ref.url && same(ref.url, url) || ref.source?.meta?.dramaAssetId === card.id)) return []
    return [{ intentKey: intent.key, candidateKey: final.key, url }]
  })
  // Do not silently choose a subset when the model lacks room, or use one source for two distinct names.
  const unique = options.filter(option => !options.some(other => other !== option && same(option.url, other.url)))
  return unique.length <= model.imageReferenceCapacity ? unique : []
}
