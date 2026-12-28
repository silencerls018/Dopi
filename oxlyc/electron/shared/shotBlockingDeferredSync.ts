import { applyShotBlockingCue, formatShotBlockingCue, legacyShotDiagramRefs, type ShotBlockingCue } from './shotBlockingDraft'
import { isBoundShotBlockingImage, type ShotBlockingEndpoints } from './shotBlockingLinks'
import { shotBlockingCue, shotBlockingEndpoints } from './sceneCanvasTool'
import { shotCueWriteBlockReason } from './shotCueWriteBlockReason'
import { videoAssetReferenceRange } from './assetReferenceName'

export type ShotBlockingDeferredVideoSync = {
  cue: ShotBlockingCue
  baseCueLine: string | null
  baseCuePresent?: boolean
  endpoints?: ShotBlockingEndpoints
  baseEndpoints?: ShotBlockingEndpoints | null
  referenceMentions?: true
  preserveVideoPrompt?: true
}

type Node = { id: string; kind: string; prompt?: string; locked?: boolean; status?: string; meta?: Record<string, unknown> }

export function isDeferredShotDrawing(node: Node) {
  return !!node.meta?.shotBlockingDeferredVideoSync && isBoundShotBlockingImage(node)
}

function sameEndpoints(left: unknown, right: unknown) {
  if (left == null || right == null) return left == null && right == null
  const a = shotBlockingEndpoints.safeParse(left).data
  const b = shotBlockingEndpoints.safeParse(right).data
  return !!a && !!b && a.startVideoId === b.startVideoId && a.endVideoId === b.endVideoId && a.note === b.note
}

/** Consume the drawing's intent and edit its video in one document transaction. */
export function resumeDeferredShotBlocking<T extends Node>(nodes: T[]) {
  const resumed = new Map<string, ShotBlockingCue | undefined>()
  let updated = nodes
  if (!nodes.some(isDeferredShotDrawing)) return { nodes, resumed }
  const byId = new Map(nodes.map((node, index) => [node.id, index]))
  for (const [index, image] of nodes.entries()) {
    if (!isDeferredShotDrawing(image)) continue
    const videoIndex = byId.get(String(image.meta!.blockingForVideoNodeId))
    if (videoIndex === undefined) continue
    const video = updated[videoIndex]
    if (video.kind !== 'video' || video.meta?.projectReferenceProxy || video.meta?.classificationMirrorOf || shotCueWriteBlockReason(video)) continue
    const intent = image.meta!.shotBlockingDeferredVideoSync as Partial<ShotBlockingDeferredVideoSync>
    const cue = shotBlockingCue.safeParse(intent.cue).data
    if (!cue || (intent.baseCueLine !== null && typeof intent.baseCueLine !== 'string')) continue
    const oldLine = typeof video.meta?.shotBlockingCueLine === 'string' ? video.meta.shotBlockingCueLine : null
    const line = formatShotBlockingCue(cue)
    if (!intent.preserveVideoPrompt && oldLine !== intent.baseCueLine && oldLine !== line) continue
    const endpoints = shotBlockingEndpoints.safeParse(intent.endpoints).data
    if (intent.endpoints !== undefined && (!endpoints ||
      (!sameEndpoints(video.meta?.shotBlockingEndpoints, intent.baseEndpoints) && !sameEndpoints(video.meta?.shotBlockingEndpoints, endpoints)) ||
      [endpoints.startVideoId,endpoints.endVideoId].some(id => id && nodes[byId.get(id) ?? -1]?.kind !== 'video'))) continue
    const before = video.prompt ?? ''
    if (!intent.preserveVideoPrompt && intent.baseCuePresent) {
      const range = videoAssetReferenceRange(before)
      const lines = range && before.slice(range.start, range.end).split(/\r?\n/u)
      if (!lines?.some(text => text === intent.baseCueLine || text === line)) continue
    }
    let prompt: string
    try { prompt = intent.preserveVideoPrompt ? before : applyShotBlockingCue(before, cue, oldLine ?? undefined, video.meta?.shotBlockingContinuity) }
    catch { continue } // A user edited the managed paragraph. Keep both their text and the draft available.
    const oldRefs = intent.preserveVideoPrompt ? [] : legacyShotDiagramRefs(before)
    const previous = Array.isArray(video.meta?.shotBlockingDiagramRefs) ? video.meta.shotBlockingDiagramRefs : []
    if (updated === nodes) updated = nodes.slice()
    updated[videoIndex] = { ...video, ...(intent.preserveVideoPrompt ? {} : {prompt}), meta: { ...video.meta,
      ...(!intent.preserveVideoPrompt && { shotBlockingCueLine: line }),
      ...(intent.referenceMentions === true && { shotBlockingReferenceMentions: true }),
      ...(endpoints && { shotBlockingEndpoints: endpoints }),
      ...(oldRefs.length && { shotBlockingDiagramRefs: [...new Set([...previous, ...oldRefs])] }) } }
    const meta = { ...image.meta }
    delete meta.shotBlockingDeferredVideoSync
    updated[index] = { ...image, meta }
    resumed.set(video.id, intent.preserveVideoPrompt ? undefined : cue)
  }
  return { nodes: updated, resumed }
}
