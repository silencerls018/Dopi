import { create } from 'zustand'
import { DEFAULT_WORK_DOTS, hasWorkPattern, normalizeWorkDots, type WorkDotPreference } from './workDotMatrixModel'

const STORAGE_KEY = 'oxlyc.work-dot-matrix.v1'
function read(): WorkDotPreference {
  try { return normalizeWorkDots(JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}')) }
  catch { return { ...DEFAULT_WORK_DOTS } }
}
export const useWorkDotPreference = create<WorkDotPreference>(() => read())

/** A paused pattern is still the selected icon. The renderer handles motion separately. */
export function useWorkPatternEnabled(): boolean {
  return useWorkDotPreference(hasWorkPattern)
}

export function setWorkDotPreference(patch: Partial<WorkDotPreference>): void {
  const current = useWorkDotPreference.getState()
  const mode = patch.mode ?? (patch.style ? 'pattern' : current.mode)
  const next = normalizeWorkDots({ ...current, ...patch, mode })
  useWorkDotPreference.setState(next)
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(next)) } catch { /* Keep the current session usable. */ }
}
