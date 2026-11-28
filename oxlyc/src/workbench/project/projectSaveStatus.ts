import { create } from 'zustand'

export type ProjectSavePhase = 'waiting' | 'pending' | 'saving' | 'saved' | 'error'
type SaveStatus = {
  projectId: string
  epoch: number
  revision: number
  attempt: number
  phase: ProjectSavePhase
  lastSavedAt: number | null
  error: string | null
}

// Session-only feedback. A timestamp comes from a loaded record or a successful disk receipt.
export const useProjectSaveStatus = create<SaveStatus>(() => ({
  projectId: '', epoch: 0, revision: 0, attempt: 0, phase: 'waiting', lastSavedAt: null, error: null,
}))

export function initializeProjectSaveStatus(projectId: string, savedAt?: number, reset = false): number {
  const current = useProjectSaveStatus.getState()
  if (!reset && current.projectId === projectId) return current.epoch
  const lastSavedAt = typeof savedAt === 'number' && Number.isFinite(savedAt) && savedAt > 0 ? savedAt : null
  useProjectSaveStatus.setState({
    projectId, epoch: current.epoch + 1, revision: 0, attempt: 0,
    phase: lastSavedAt ? 'saved' : 'waiting', lastSavedAt, error: null,
  })
  return current.epoch + 1
}

export function createProjectSaveStatusTracker(projectId: string, savedAt?: number) {
  const epoch = initializeProjectSaveStatus(projectId, savedAt)
  const current = () => useProjectSaveStatus.getState()
  const isCurrent = () => current().projectId === projectId && current().epoch === epoch
  return {
    revision: () => current().revision,
    changed() {
      if (!isCurrent()) return
      useProjectSaveStatus.setState((state) => ({
        revision: state.revision + 1,
        // A failed save stays visible until another write actually starts.
        phase: state.phase === 'error' || state.phase === 'saving' ? state.phase : 'pending',
      }))
    },
    begin(revision: number) {
      const attempt = current().attempt + 1
      if (isCurrent()) useProjectSaveStatus.setState({ attempt, phase: 'saving' })
      const acceptsReceipt = () => isCurrent() && current().attempt === attempt
      return {
        saved(timestamp: number) {
          if (!acceptsReceipt()) return
          useProjectSaveStatus.setState({
            lastSavedAt: timestamp,
            phase: current().revision === revision ? 'saved' : 'pending',
            error: null,
          })
        },
        failed(error: unknown) {
          if (!acceptsReceipt()) return
          const message = error instanceof Error ? error.message : String(error)
          useProjectSaveStatus.setState({
            phase: 'error',
            error: message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, ''),
          })
        },
      }
    },
  }
}

export function savedTimeLabel(savedAt: number, now: number): { key: string; count?: number } {
  const seconds = Math.max(0, Math.floor((now - savedAt) / 1000))
  if (seconds < 5) return { key: 'justNow' }
  if (seconds < 60) return { key: 'seconds', count: seconds }
  if (seconds < 3600) return { key: 'minutes', count: Math.floor(seconds / 60) }
  if (seconds < 86400) return { key: 'hours', count: Math.floor(seconds / 3600) }
  return { key: 'days', count: Math.floor(seconds / 86400) }
}
