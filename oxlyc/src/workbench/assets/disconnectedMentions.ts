import { createContext } from 'react'
import { isBoundShotBlockingImage } from '../../../electron/shared/shotBlockingLinks'
import { isVideoReferenceImageUrl, videoPromptReferenceMedia } from '../../../electron/shared/drama/videoCardSubmission'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { getGenerationNodeExecutionKind } from '../generationCanvas/model/generationNodeKinds'
import type { ResolvedGenerationReferences } from '../generationCanvas/runner/generationReferenceResolver'
import { usesPinnedVideoImages } from '../generationCanvas/runner/videoCardInputs'
import { crewVideoReferenceDeclarations } from '../generationCanvas/runner/crewVideoReferences'
import { parsePromptSegments, type PromptMentionReference } from './promptMentions'

// One entry per occurrence. The saved prompt keeps the original URL so reconnecting restores it.
export const DisconnectedMentions = createContext<readonly string[]>([])

export function disconnectedMentionUrls(node: GenerationCanvasNode, references: readonly PromptMentionReference[],
  inputs?: Partial<ResolvedGenerationReferences>): string[] {
  if (!node.prompt?.includes('@[asset:') || isBoundShotBlockingImage(node)) return []
  const attached = new Set(references.map(reference => reference.url))
  const meta = node.meta ?? {}
  // A model change can temporarily hide an upload. An additional wire or a legacy
  // node-ID reference to the same file also keeps every occurrence connected.
  for (const value of [
    meta.referenceImageUrls, meta.referenceImageUrl, meta.referenceVideoUrls, meta.referenceAudioUrls,
    meta.sourceVideoUrl, meta.firstFrameUrl, meta.lastFrameUrl, meta.first_frame_url, meta.last_frame_url,
    meta.referenceImages, meta.upstreamResultUrls, node.references,
    inputs?.referenceImages, inputs?.orderedReferenceImages, inputs?.referenceVideos, inputs?.referenceAudios,
    inputs?.firstFrameUrl, inputs?.lastFrameUrl, inputs?.relayFromVideoUrl, inputs?.connectedDiagramUrls,
    inputs?.styleReferenceImages, inputs?.characterReferenceImages, inputs?.compositionReferenceImages,
  ]) {
    for (const url of Array.isArray(value) ? value : [value]) if (typeof url === 'string') attached.add(url.trim())
  }
  const bindings = meta.directorReferenceBindings
  if (Array.isArray(bindings)) {
    for (const binding of bindings) if (typeof binding?.url === 'string') attached.add(binding.url.trim())
  }
  const video = getGenerationNodeExecutionKind(node.kind) === 'video'
  if (video) {
    for (const { url } of videoPromptReferenceMedia(node.prompt)) attached.add(url)
    for (const { url } of crewVideoReferenceDeclarations(node.prompt, meta)) attached.add(url)
  }
  const pinned = video && usesPinnedVideoImages(node, inputs)
  return parsePromptSegments(node.prompt, true).flatMap(segment =>
    segment.type === 'mention' && !segment.cardName && !attached.has(segment.url) &&
      !(pinned && isVideoReferenceImageUrl(segment.url)) ? [segment.url] : [])
}
