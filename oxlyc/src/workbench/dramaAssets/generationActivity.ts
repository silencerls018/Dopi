// Library and canvas subscribers share this state without loading the generation engine.
const reservedByProject = new Map<string, ReadonlySet<string>>()
const projectListeners = new Map<string, Set<() => void>>()

export function activeDramaGenerationAssets(projectId: string): ReadonlySet<string> | undefined {
  return reservedByProject.get(projectId)
}

export function watchDramaGenerationAssets(projectId: string, listener: () => void) {
  const listeners = projectListeners.get(projectId) ?? new Set<() => void>()
  projectListeners.set(projectId, listeners)
  listeners.add(listener)
  return () => {
    if (listeners.delete(listener) && !listeners.size) projectListeners.delete(projectId)
  }
}

// Reserve before writing prompts or granting spend, including assets in later dependency waves.
export function reserveAssets(projectId: string, ids: readonly string[]) {
  const owned = new Set(ids)
  reservedByProject.set(projectId, new Set([...(reservedByProject.get(projectId) ?? []), ...owned]))
  const notify = () => projectListeners.get(projectId)?.forEach(listener => listener())
  notify()
  return (id: string) => {
    if (!owned.delete(id)) return
    const remaining = new Set(reservedByProject.get(projectId))
    remaining.delete(id)
    if (remaining.size) reservedByProject.set(projectId, remaining)
    else reservedByProject.delete(projectId)
    notify()
  }
}
