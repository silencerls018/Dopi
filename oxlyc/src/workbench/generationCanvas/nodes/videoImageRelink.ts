import { videoReferenceListRanges } from '../../../../electron/shared/drama/sceneAnchorReference'
import { parsePromptSegments } from '../../../../electron/shared/promptMentions'
import { referenceFileKey } from '../../../../electron/shared/drama/canvasCardImage'
import { videoSceneMatchRank, type SceneCharacterLooks } from '../../project/videoAssetCatalog'
import type { GenerationCanvasNode, GenerationCanvasEdge } from '../model/generationCanvasTypes'
import { magicBindings, type MagicReferenceBinding } from '../model/magicReferenceBindings'
import { resolveReferenceUrl } from '../runner/referenceUrl'
import { hasReferenceUpload, type referenceSourceLookup } from './magicReferenceSources'
import { isDefaultImageName, type MagicReferenceIntent, type ProjectReferenceCandidate } from './magicReferenceLinks'
import { isPinnedCardVersion } from './referenceFileChoices'

const normalize = (name: string) => name.normalize('NFKC').trim().toLowerCase()

/** A deleted chip followed by a fresh @ of the same card can reuse the direct upload.
 * A free-standing upload, a hand wire or a separately pinned version is never expendable. */
export function retiredImageSlot(target: GenerationCanvasNode, intent: MagicReferenceIntent,
  candidate: ProjectReferenceCandidate, bindings: MagicReferenceBinding[], sources: ReturnType<typeof referenceSourceLookup>,
  nodes: GenerationCanvasNode[], edges: GenerationCanvasEdge[]) {
  const card = candidate.approvedBaseCardId
  const uploads = target.meta?.referenceImageUrls
  if (target.kind !== 'video' || intent.structured || intent.url || !intent.libraryName || !card ||
    candidate.assetKind !== 'image' || !Array.isArray(uploads) || !uploads.length ||
    hasReferenceUpload(target, candidate.url) || !bindings.length) return
  const prior = bindings.filter(binding => {
    if (!uploads.includes(binding.url) || binding.addedName && normalize(binding.name) !== normalize(intent.name)) return false
    const source = sources.get(binding)
    return source?.result?.type === 'image' && source.result.url === binding.url &&
      source.meta?.dramaAssetId === card && !source.meta.canvasTitleOverride
  })
  const urls = new Set(prior.map(row => row.url))
  if (urls.size !== 1) return
  const url = prior[0].url
  if (bindings.some(row => row.url === url && !prior.includes(row))) return
  if (!isolatedImageUpload(target, url, nodes, edges, { card, name: intent.name })) return
  return url
}

export function isolatedImageUpload(target: GenerationCanvasNode, url: string, nodes: GenerationCanvasNode[],
  edges: GenerationCanvasEdge[], follow?: { card: string; name: string }) {
  const uploads = target.meta?.referenceImageUrls
  if (target.kind !== 'video' || target.locked || ['queued', 'running', 'recoverable'].includes(target.status ?? '') ||
    !Array.isArray(uploads) || !uploads.includes(url)) return false
  const key = referenceFileKey('image', url)
  const matches = (value: unknown) => typeof value === 'string' && !!value && referenceFileKey('image', value) === key
  if (uploads.filter(matches).length !== 1 ||
    parsePromptSegments(target.prompt ?? '').some(part => part.type === 'mention' && matches(part.url))) return false
  const saved = target.meta?.videoAssetBindings
  if (Array.isArray(saved) && saved.some(row => matches(row?.imageUrl) &&
    (!follow || row.id !== follow.card || row.imageVersionId || row.replacesCardId || row.referencePolicy !== 'follow' ||
      row.tag !== follow.name && row.name !== follow.name))) return false
  const index = new Map(nodes.map(node => [node.id, node]))
  if (edges.some(edge => edge.target === target.id && matches(index.get(edge.source)?.result?.url))) return false
  const meta = target.meta ?? {}
  const other = ['firstFrameUrl', 'lastFrameUrl', 'first_frame_url', 'last_frame_url', 'firstFrameRef', 'lastFrameRef',
    'firstFrameReference', 'lastFrameReference', 'referenceImageUrl', 'referenceImageRef', 'image_url', 'imageUrl',
    'image', 'referenceImages', 'upstreamResultUrls'].flatMap(field => meta[field] ?? [])
  return ![...(target.references ?? []), ...other].some(ref => matches(resolveReferenceUrl(index, ref)))
}

/** The caption in a material list can suggest a correction. It must never rebind a physical file by itself. */
export function videoImageRelinker(target: GenerationCanvasNode, images: ProjectReferenceCandidate[],
  looks: SceneCharacterLooks | undefined, canvasId?: string, canvasName?: string) {
  const prompt = target.prompt ?? ''
  const sections = videoReferenceListRanges(prompt)
  const saved = target.meta?.videoAssetBindings
  const bindings = magicBindings(target)
  function caption(end: number) {
    if (!looks?.libraryByName || !sections.some(range => end > range.start && end <= range.end)) return
    const tail = normalize(prompt.slice(end, end + 200).split(/[\r\n]/u, 1)[0])
    // Longest whole label, including multi-word names. Never match a prefix of another prop.
    for (let i = tail.length; i > 0; i--) {
      if (i < tail.length && !/[\s，。；;：:,<>、]/u.test(tail[i])) continue
      const name = tail.slice(0, i).trimEnd()
      const cards = looks.libraryByName.get(name)
      if (!cards?.length) continue
      const scope = looks.scopedRoles?.get(name) ?? looks.get(name)
      const rank = (card: typeof cards[number]) => scope ? Number(scope.has(card.id)) :
        canvasId && card.canvasIds.includes(canvasId) ? 4 : videoSceneMatchRank(canvasName ?? '', card.sceneIds)
      const best = Math.max(...cards.map(rank))
      const matches = cards.filter(card => rank(card) === best)
      if (matches.length === 1 && (!scope || best)) return matches[0]
      return
    }
  }
  function restoreCaptions(intent: MagicReferenceIntent): MagicReferenceIntent[] {
    if (intent.structured || intent.pinnedFile || intent.libraryName || !isDefaultImageName(intent.name) ||
      intent.key.startsWith('voice:')) return [intent]
    // Each restored line has its own owner. Never apply the same picker choice to two props.
    const recovered = new Map<string, MagicReferenceIntent>()
    for (const occurrence of intent.occurrences) {
      const card = caption(occurrence.end)
      const key = card ? 'caption:' + card.id : intent.key
      const found = recovered.get(key)
      if (found) { found.occurrences.push(occurrence); continue }
      const occurrences = [occurrence]
      if (!card) {
        recovered.set(key, { ...intent, occurrences, sceneLook: 'choose' })
        continue
      }
      const candidates = images.filter(row => row.approvedBaseCardId === card.id && row.url === card.finalImageUrl)
      recovered.set(key, { key, occurrences, candidates, structured: false, name: card.name,
        retainName: false, libraryName: true, sceneLook: 'choose' })
    }
    return [...recovered.values()]
  }
  function offerReplacement(intent: MagicReferenceIntent) {
    if (!intent.structured || intent.legacyCard || !intent.url) return false
    const exact = intent.candidates.filter(row => row.url === intent.url && row.assetKind === 'image')
    const generic = isDefaultImageName(intent.name)
    if (!generic && !exact.some(row => row.sourceAssetId)) return false
    // Even an unmentioned edge must not reopen every other output titled "Image".
    if (generic && (exact.length || !intent.candidates.length)) intent.candidates = exact
    else if (generic) return false
    if (!exact.length || !intent.occurrences.length || intent.pinnedFile ||
      Array.isArray(saved) && saved.some(row => row?.imageUrl === intent.url &&
        (row.imageVersionId || typeof row.id === 'string' && isPinnedCardVersion(row.id, images)))) return generic
    const cards = intent.occurrences.map((item, ordinal) => {
      // Older linkers appended " 图片" before the authored caption. Ignore only our own insertion.
      const binding = generic && bindings.find(row => row.url === intent.url && row.ordinal === ordinal)
      const prefix = binding && binding.addedName && isDefaultImageName(binding.name) ? ' ' + binding.name : ''
      return caption(item.end + (prefix && prompt.startsWith(prefix + ' ', item.end) ? prefix.length : 0))
    })
    const card = cards[0]
    if (!card || cards.some(item => item?.id !== card.id) ||
      !generic && !exact.some(row => row.sourceAssetId === card.id)) return generic
    const approved = images.filter(row => row.approvedBaseCardId === card.id && row.url === card.finalImageUrl)
    intent.name = card.name
    intent.candidates = [...exact, ...approved]
    return true
  }
  return { restoreCaptions, offerReplacement }
}
