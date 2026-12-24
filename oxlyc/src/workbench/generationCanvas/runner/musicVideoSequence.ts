import { moveArrayItem } from '../../assets/assetTypes'
import type { ReferenceFill } from './referenceSlots'

// A connected clip can be regenerated. Track its node, never a previous result URL.
const clipKey = (fill: ReferenceFill) => fill.origin.type === 'edge' ? 'node:' + fill.origin.sourceNodeId : fill.url ?? ''

export function moveMusicVideo(fills: readonly ReferenceFill[], from: number, to: number) {
  const keys = fills.flatMap(fill => fill.url ? [clipKey(fill)] : [])
  return moveArrayItem(keys, from, to)
}

/** Ignore removed keys and append new clips. No saved key can restore an unlinked file. */
export function orderMusicVideos(fills: ReferenceFill[], saved: unknown) {
  if (!Array.isArray(saved)) return fills
  const order = new Map(saved.map((key, index) => [key, index]))
  const rank = (fill: ReferenceFill) => order.get(clipKey(fill)) ?? saved.length
  return fills.sort((a, b) => rank(a) - rank(b)).map((fill, position) => ({ ...fill, position }))
}
