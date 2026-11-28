const queues = new Map<string, ReadonlyMap<string, () => void>>()
const listeners = new Map<string, Set<() => void>>()
const empty: ReadonlyMap<string, () => void> = new Map()

export const waitingDramaAssets = (projectId: string) => queues.get(projectId) ?? empty
export function watchWaitingDramaAssets(projectId: string, callback: () => void) {
  const group = listeners.get(projectId) ?? new Set()
  listeners.set(projectId, group)
  group.add(callback)
  return () => { group.delete(callback); if (!group.size) listeners.delete(projectId) }
}
function publish(projectId: string, next: Map<string, () => void>) {
  if (next.size) queues.set(projectId, next)
  else queues.delete(projectId)
  listeners.get(projectId)?.forEach(callback => callback())
}
export function stopWaitingDramaAssets(projectId: string, ids: readonly string[]) {
  const current = new Map(waitingDramaAssets(projectId))
  for (const id of ids) {
    current.get(id)?.()
    current.delete(id)
  }
  publish(projectId, current)
}
/** Only unstarted assets are registered. Each independent batch removes its own entries. */
export function registerWaitingDramaAssets(projectId: string, ids: string[], onStop: (id: string) => void) {
  const stopped = new Set<string>()
  const current = new Map(waitingDramaAssets(projectId))
  const owned = new Map(ids.map(id => [id, () => { stopped.add(id); onStop(id) }] as const))
  for (const [id, stop] of owned) current.set(id, stop)
  publish(projectId, current)
  const remove = (id: string) => {
    const latest = waitingDramaAssets(projectId)
    if (!owned.has(id) || latest.get(id) !== owned.get(id)) return
    const next = new Map(latest)
    next.delete(id)
    publish(projectId, next)
  }
  return { stopped, remove, finish: () => owned.forEach((_, id) => remove(id)) }
}
