import { isCanvasAssistantRole } from './canvasAssistant'

export function isDoubaoCanvasRole(roleId: string): boolean {
  return roleId.startsWith('canvas-native-doubao:') && isCanvasAssistantRole(roleId)
}

export function isDoubaoAccountKey(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
}

/** Apply the history limit independently to each account and to unbound legacy chats. */
export function retainDoubaoAccountThreads<T extends { id: string; doubaoAccountKey?: string }>(
  newestFirst: readonly T[], limit: number, mustKeep: (thread: T) => boolean,
): T[] {
  const kept = new Set<string>()
  const counts = new Map<string | undefined, number>()
  const keep = (thread: T) => {
    kept.add(thread.id)
    counts.set(thread.doubaoAccountKey, (counts.get(thread.doubaoAccountKey) ?? 0) + 1)
  }
  for (const thread of newestFirst) if (mustKeep(thread)) keep(thread)
  for (const thread of newestFirst) {
    if (!kept.has(thread.id) && (counts.get(thread.doubaoAccountKey) ?? 0) < limit) keep(thread)
  }
  return newestFirst.filter(thread => kept.has(thread.id))
}
