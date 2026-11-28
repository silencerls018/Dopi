import type { CanvasAgentUsage } from '../../shared/nativeCanvas'

const active = new Set<CanvasAgentUsage>()

export function trackAssistantUsage(agent: CanvasAgentUsage['agent'], purpose: CanvasAgentUsage['purpose']) {
  const entry = { agent, purpose }
  active.add(entry)
  return () => { active.delete(entry) }
}

export function assistantUsage(): CanvasAgentUsage[] {
  return Array.from(active)
}
