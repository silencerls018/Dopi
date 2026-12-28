import type { CanvasChatActivity } from '../../../../electron/shared/canvasChat'
import { verifiedTaskReply } from './canvasTaskOutcome'

/** One model turn may span several user messages. A tool that started before a
 * follow-up still belongs to its original request, even if its result arrives
 * after the provider acknowledges the follow-up. */
export function createCanvasTurnEvidence(canvasId: string, request: string, selectedNodeIds: string[]) {
  const byId = new Map<string, CanvasChatActivity>()
  let previous = new Set<string>()
  const events = () => [...byId.values()].filter(e => !previous.has(e.id))
  const verify = (reply: string) => verifiedTaskReply({ canvasId, request, reply, selectedNodeIds, events: events() })
  return {
    events, verify,
    bind(instruction: string, ids: string[]) { request = instruction; selectedNodeIds = ids },
    record(activity: CanvasChatActivity) {
      if (activity.status !== 'running' || !byId.has(activity.id)) byId.set(activity.id, activity)
    },
    // Capture at send time. A rejected steer never splits the original turn.
    prepare(next: string) {
      const before = new Set(byId.keys())
      return () => {
        const prior = request, priorIds = previous
        request = next
        previous = before
        return () => { request = prior; previous = priorIds }
      }
    },
  }
}
