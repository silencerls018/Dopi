import { getDesktopBridge } from '../../../desktop/bridge'
import { decodePromptMentionUrl } from '../../../../electron/shared/drama/cardReference'
import { hasExplicitImageNumbers, imageCopyMap } from '../../../../electron/shared/drama/imageReferenceCopies'
import { diagramUrlMatcher } from '../../../../electron/shared/blockingVideoReferences'
import { encodeMention } from '../../assets/promptMentions'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { isVideoLikeGenerationNodeKind } from '../model/generationNodeKinds'
import { currentArchetypeMode, referenceInputMode } from '../nodes/controls/archetypeMeta'
import { asTrimmedString, readStringArray, resolveTaskArchetype, selectedVendor, uniqueStrings } from './catalogTaskResolve'
import type { ResolvedGenerationReferences } from './generationReferenceResolver'

/** The panel, graph and saved prompt retain every original identity. Only the outgoing slots share a file. */
export async function videoImageCopies(projectId: string, node: GenerationCanvasNode,
  refs: Partial<ResolvedGenerationReferences>, diagrams: readonly string[] = []) {
  if (!projectId || !isVideoLikeGenerationNodeKind(node.kind) || hasExplicitImageNumbers(node.prompt ?? '')) return
  const meta = node.meta ?? {}
  const profile = resolveTaskArchetype(meta)
  const doubao = selectedVendor(node) === 'doubao-native-video'
  const mode = profile && (doubao ? referenceInputMode(profile, meta) : currentArchetypeMode(profile, meta))
  const slot = mode?.slots.find(row => row.kind === 'image_ref')
  // Some vendors encode the first/last pair as an image array. Its two positions are significant.
  if (mode && (!slot || mode.intent === 'single' || mode.intent === 'firstlast')) return
  // Doubao's video adapter consumes a generic fallback first frame as an ordinary reference.
  const fallback = doubao && (refs.firstFrameUrl || asTrimmedString(meta.firstFrameUrl) || asTrimmedString(meta.first_frame_url))
  const order = uniqueStrings([
    ...(refs.orderedReferenceImages ?? refs.referenceImages ?? []),
    ...(doubao ? refs.referenceImages ?? [] : []),
    ...readStringArray(meta.referenceImages), ...(fallback ? [fallback] : []), ...readStringArray(meta.referenceImageUrls),
    ...(doubao ? [asTrimmedString(meta.referenceImageUrl)] : []),
  ])
  if (!order.length) return
  const diagram = diagramUrlMatcher(diagrams)
  const reserved = new Set([
    ...(refs.referenceVideos ?? []), ...(refs.referenceAudios ?? []),
    ...readStringArray(meta.referenceVideoUrls), ...readStringArray(meta.referenceAudioUrls),
    ...(refs.styleReferenceImages ?? []), ...(refs.characterReferenceImages ?? []), ...(refs.compositionReferenceImages ?? []),
    ...readStringArray(meta.styleReferenceImages), ...readStringArray(meta.characterReferenceImages), ...readStringArray(meta.compositionReferenceImages),
  ])
  // firstFrameUrl also has a generic fallback to the first connected image, even without a frame slot.
  if (!mode || mode.slots.some(s => s.kind === 'first_frame' || s.kind === 'last_frame')) {
    for (const value of [refs.firstFrameUrl, refs.lastFrameUrl, meta.firstFrameUrl, meta.lastFrameUrl, meta.first_frame_url, meta.last_frame_url])
      if (typeof value === 'string') reserved.add(value)
  }
  // The panel may already have omitted an edge at the slot cap. Its chip can share a visible file,
  // but an unrelated off-panel file must never be added to the outgoing list.
  const candidates = refs.orderedReferenceImages ? uniqueStrings([...order, ...(refs.referenceImages ?? [])]) : order
  const aliases = await imageCopyMap(projectId, candidates.filter(url => !diagram(url) && !reserved.has(url)),
    getDesktopBridge()?.assets?.identicalProjectImages)
  if (!aliases.size || !Array.from(aliases.values()).some(url => order.includes(url))) return
  const canonical = (url: string) => aliases.get(url) ?? url
  const images = uniqueStrings(order.map(canonical))
  if (slot && images.length < slot.min) return
  const requestMeta = { ...meta, referenceImages: images, referenceImageUrls: images,
    ...(doubao && typeof meta.referenceImageUrl === 'string' && { referenceImageUrl: canonical(meta.referenceImageUrl) }) }
  const references = { ...refs, referenceImages: images, orderedReferenceImages: images,
    ...(fallback && { firstFrameUrl: canonical(fallback) }) }
  return {
    node: { ...node, meta: requestMeta }, references, canonical,
    // Validate each declaration by its own identity. A copy is only valid when its retained file made the cap.
    accepted(images: string[]) {
      const sent = new Set(images)
      return [...images, ...Array.from(aliases).flatMap(([alias, url]) => sent.has(url) ? [alias] : [])]
    },
    project(prompt: string) {
      return prompt.replace(/@\[asset:([^\]]+)\]/gu, (marker, payload: string) => {
        const retained = aliases.get(decodePromptMentionUrl(payload))
        return retained ? encodeMention(retained) : marker
      })
    },
  }
}
