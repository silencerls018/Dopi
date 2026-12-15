import { parseDramaCardReference } from '../../../../electron/shared/drama/cardReference'
import type { CanvasCardScope } from '../../../../electron/shared/drama/canvasCardImage'
import { needsVideoAssetDirectory, hasVideoCardMentions, resolveVideoCardSubmission } from '../../../../electron/shared/drama/videoCardSubmission'
import type { DramaVideoAsset } from '../../../../electron/shared/drama/videoAssetDirectory'
import { isVideoLikeGenerationNodeKind } from '../model/generationNodeKinds'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import type { ResolvedGenerationReferences } from './generationReferenceResolver'
import { readStringArray, resolveTaskArchetype, uniqueStrings } from './catalogTaskResolve'
import { referenceInputMode } from '../nodes/controls/archetypeMeta'

const imageFields = ['referenceImages', 'referenceImageUrls', 'orderedReferenceImages', 'upstreamResultUrls',
  'styleReferenceImages', 'characterReferenceImages', 'compositionReferenceImages', 'firstFrameUrl', 'lastFrameUrl',
  'input_urls', 'image_urls', 'images', 'reference_images', 'reference_image_urls', 'image_url', 'image',
  'first_frame_url', 'last_frame_url', 'firstFrameRef', 'firstFrameReference', 'lastFrameRef', 'lastFrameReference']
const fixedImageFields = new Set(['styleReferenceImages', 'characterReferenceImages', 'compositionReferenceImages',
  'firstFrameUrl', 'lastFrameUrl', 'first_frame_url', 'last_frame_url', 'firstFrameRef', 'firstFrameReference',
  'lastFrameRef', 'lastFrameReference', 'image_url', 'image'])

function hasLogicalCard(node: GenerationCanvasNode, refs: Partial<ResolvedGenerationReferences>) {
  if (hasVideoCardMentions(node.prompt ?? '') || refs.referenceImageAssets?.some(row => parseDramaCardReference(row.url))) return true
  return [node.meta ?? {}, refs].some(record => imageFields.some(key => {
    const value = (record as Record<string, unknown>)[key]
    return Array.isArray(value) ? value.some(url => typeof url === 'string' && parseDramaCardReference(url)) :
      typeof value === 'string' && parseDramaCardReference(value)
  }))
}

export function needsVideoCardInputs(node: GenerationCanvasNode, refs: Partial<ResolvedGenerationReferences> = {}) {
  return isVideoLikeGenerationNodeKind(node.kind) &&
    (hasLogicalCard(node, refs) || needsVideoAssetDirectory(node.prompt ?? '', node.meta?.videoAssetBindings))
}

/** Saved card prompts can pin a physical image in the body, independently of an edge. */
export function usesPinnedVideoImages(node: GenerationCanvasNode, refs: Partial<ResolvedGenerationReferences> = {}) {
  return node.meta?.verifyVideoCardMentions === true || hasLogicalCard(node, refs)
}

export function prepareVideoCardInputs(node: GenerationCanvasNode, refs: Partial<ResolvedGenerationReferences>, projectId: string,
  cards: readonly DramaVideoAsset[], canvas?: CanvasCardScope) {
  const prompt = node.prompt ?? ''
  const strictCards = usesPinnedVideoImages(node, refs)
  const resolved = resolveVideoCardSubmission(projectId, prompt, cards, !strictCards, {
    nodes: canvas?.nodes ?? [], targetId: node.id, ...canvas, targetMeta: node.meta, videoAssetBindings: node.meta?.videoAssetBindings,
  })
  function replaceFields<T extends Record<string, unknown>>(record: T): T {
    const out: Record<string, unknown> = { ...record }
    for (const key of imageFields) {
      const value = record[key]
      const resolveUrl = fixedImageFields.has(key) ? resolved.fixedImageUrl : resolved.imageUrl
      if (typeof value === 'string') {
        const url = resolveUrl(value)
        if (url === undefined) delete out[key]
        else out[key] = url
      } else if (Array.isArray(value)) {
        out[key] = [...new Set(value.map(item => typeof item === 'string' ? resolveUrl(item) : item).filter(item => item !== undefined))]
      }
    }
    return out as T
  }
  const meta = replaceFields(node.meta ?? {})
  const references = replaceFields(refs)
  for (const [kind, key] of [['audio','referenceAudioUrls'], ['video','referenceVideoUrls']] as const) {
    const urls = resolved.media.filter(row => row.kind === kind).map(row => row.url)
    if (urls.length) meta[key] = uniqueStrings([...readStringArray(meta[key]), ...urls])
  }
  if (references.referenceImageAssets) references.referenceImageAssets = references.referenceImageAssets.flatMap(row => {
    const url = resolved.imageUrl(row.url)
    return url ? [{ ...row, url }] : []
  })
  // Append after existing uploads/edges; the final model-specific slot order and cap still apply.
  const urls = [...resolved.images.keys()]
  const archetype = resolveTaskArchetype(meta)
  if (!archetype || referenceInputMode(archetype, meta).slots.some(slot => slot.kind === 'image_ref'))
    meta.referenceImageUrls = uniqueStrings([...readStringArray(meta.referenceImageUrls), ...urls])
  if (!archetype) {
    const order = uniqueStrings([...readStringArray(meta.referenceImages), ...(references.referenceImages ?? []),
      ...readStringArray(meta.referenceImageUrls)])
    meta.referenceImages = order
    meta.referenceImageUrls = order
  }
  return { node: { ...node, meta, prompt: resolved.prompt }, references, images: resolved.images, mentions: resolved.mentions }
}
