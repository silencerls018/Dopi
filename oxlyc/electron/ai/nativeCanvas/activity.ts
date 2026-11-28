/** Keep project lifecycle checks independent of Codex process/IPC imports. */
const active = new Map<string, { projectId: string; abort: () => void }>()
const resourceCleanup = new Set<(projectId?: string) => Promise<void>>()
export function registerNativeCanvasResourceCleanup(cleanup: (projectId?: string) => Promise<void>): () => void {
  resourceCleanup.add(cleanup)
  return () => { resourceCleanup.delete(cleanup) }
}
export async function closeNativeCanvasResources(projectId?: string): Promise<void> {
  await Promise.all([...resourceCleanup].map(cleanup => cleanup(projectId)))
}
export function registerNativeCanvasWork(id: string, projectId: string, abort: () => void): () => void {
  if (active.has(id)) throw new Error('原生会话请求重复')
  active.set(id, { projectId, abort })
  return () => { active.delete(id) }
}
export function hasNativeCanvasWork(projectId: string): boolean {
  return [...active.values()].some(work => work.projectId === projectId)
}
export function stopNativeCanvasWork(projectId?: string): number {
  const targets = [...active.values()].filter(work => !projectId || work.projectId === projectId)
  for (const work of targets) work.abort()
  void closeNativeCanvasResources(projectId).catch(error => console.warn('[native-canvas] connection cleanup failed', error instanceof Error ? error.message : 'unknown'))
  return targets.length
}
