import type { CanvasAgentUsage, NativeCanvasAgent } from '../../shared/nativeCanvas'
import { uiText } from '../../i18n/uiText'

const active = new Set<CanvasAgentUsage>()
const changing = new Set<NativeCanvasAgent>()
const otherTasks = new Set<{ agent: NativeCanvasAgent }>()

// Music and media share local credentials but are not canvas turns. Keep
// their activity out of the renderer's list of conversations.
export function accountInUse(agent: NativeCanvasAgent) {
  return changing.has(agent) || [...active, ...otherTasks].some(row => row.agent === agent)
}
export function beginAccountChange(agent: NativeCanvasAgent) {
  if (accountInUse(agent)) return
  changing.add(agent)
  return () => { changing.delete(agent) }
}
export function accountChanging(agent: NativeCanvasAgent) {
  return changing.has(agent)
}
export function assertAccountAvailable(agent: NativeCanvasAgent) {
  if (accountChanging(agent)) throw new Error(uiText('canvasAccountWait'))
}
export function beginNativeAccountTask(agent: NativeCanvasAgent) {
  assertAccountAvailable(agent)
  const task = { agent }
  otherTasks.add(task)
  return () => { otherTasks.delete(task) }
}
export async function withNativeAccountTask<T>(agent: NativeCanvasAgent, run: () => Promise<T>): Promise<T> {
  const release = beginNativeAccountTask(agent)
  try { return await run() } finally { release() }
}

export function trackAssistantUsage(agent: CanvasAgentUsage['agent'], purpose: CanvasAgentUsage['purpose']) {
  const entry = { agent, purpose }
  active.add(entry)
  return () => { active.delete(entry) }
}

export function assistantUsage(): CanvasAgentUsage[] {
  return Array.from(active)
}
