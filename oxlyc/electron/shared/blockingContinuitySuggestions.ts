import { blockingNodeActionText, readBlockingNodeExcerpt } from './blockingNodeExcerpt'
import { applyBlockingReference, blockingShotKeys, resolveBlockingShotUsage, sceneBlockingCueKey } from './blockingShot'
import { blockingShotSequence, type ShotNode } from './blockingShotOrder'
import type { BlockingShotEndpoints, SceneBlockingSnapshot } from './sceneBlocking'

type VideoShot = ShotNode & { prompt?: string; locked?: boolean }
type Slot = 'A' | 'B'

// Match a complete spatial statement, including names and any facing or pose.
// Arrival at a landmark and standing at that landmark share the same endpoint.
function positionKey(text?: string) {
  return (text ?? '').normalize('NFKC').toLowerCase().trim()
    .replace(/(?:走到|跑到|滑到|抵达|到达|站在|停在|位于)/gu, '在')
    .replace(/(?:处)?停下(?=[。，；;.!！\s]|$)/gu, '')
    .replace(/[\s。；;，,.！!]+/gu, '')
}

/** Suggestions are opt-in and only fill unassigned endpoints with evidence from this shot.
 * A match to both boards, a shared full-scene excerpt, or a discontinuous cut has no unique answer. */
export function blockingContinuitySuggestions<T extends VideoShot>(snapshot: SceneBlockingSnapshot, shots: readonly T[]) {
  const shotEndpoints: Record<string, BlockingShotEndpoints> = Object.create(null)
  const record = snapshot.record
  if (!record || !snapshot.sceneId || record.sceneId !== snapshot.sceneId || snapshot.sourceIssue || snapshot.canvasUnlinked)
    return { shotEndpoints, count: 0 }
  const scene = snapshot.sceneId
  const slots = (['A', 'B'] as const).map(slot => ({
    slot, key: slot === 'B' && !record.movement.trim() ? '' : positionKey(record[slot].description),
  }))
  const endings = new Map<string, { key: string; slot?: Slot; discontinuity: boolean }>()
  const onlyScript = { ...snapshot, record: null }
  for (const { shot, previous } of blockingShotSequence(shots, scene)) {
    const keys = blockingShotKeys(shot, shots, scene)
    const evidence = resolveBlockingShotUsage(onlyScript, keys, shot, shots)
    const current = resolveBlockingShotUsage(snapshot, keys, shot, shots)
    const pinned = keys.concat(sceneBlockingCueKey).some(key => Object.prototype.hasOwnProperty.call(record.bindings, key) ||
      Object.prototype.hasOwnProperty.call(record.shotPositions ?? {}, key))
    const overrides = keys.map(key => record.shotEndpoints?.[key])
    const mutable = (side: 'start' | 'end') => !shot.locked && !pinned && !overrides.some(value => value?.[side] !== undefined)
    const action = applyBlockingReference(shot.prompt ?? '', '')
    const discontinuity = /闪回|梦境|多年后|次日|翌日|转场|跳切|黑屏|空镜|flashback|next day|cutaway|time jump/iu
      .test([shot.title, readBlockingNodeExcerpt(action), blockingNodeActionText(action)].join('\n'))
    const change: BlockingShotEndpoints = {}
    const matchingSlot = (key: string) => {
      if (key.length < 4) return
      const matches = slots.filter(slot => slot.key === key)
      return matches.length === 1 ? matches[0].slot : undefined
    }
    const first = positionKey(evidence.start), last = positionKey(evidence.end)
    const startSlot = matchingSlot(first), endSlot = matchingSlot(last)
    if (!discontinuity && mutable('end') && endSlot) change.end = endSlot
    if (!discontinuity && mutable('start')) {
      const prior = previous && endings.get(previous.id)
      if (previous && prior && !prior.discontinuity && first.length >= 4 && first === prior.key &&
          (!startSlot || !prior.slot || prior.slot === startSlot)) change.start = { fromShotId: previous.id }
      else if (startSlot) change.start = startSlot
    }
    if (change.start || change.end) shotEndpoints[shot.id] = change
    const slot = change.end || current.endpoints?.end.slot
    endings.set(shot.id, { key: slot === 'A' || slot === 'B' ? slots.find(row => row.slot === slot)!.key : positionKey(current.end),
      slot: slot === 'A' || slot === 'B' ? slot : undefined, discontinuity })
  }
  return { shotEndpoints, count: Object.keys(shotEndpoints).length }
}
