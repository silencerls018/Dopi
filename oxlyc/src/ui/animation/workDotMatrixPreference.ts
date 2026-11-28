import { create } from 'zustand'
import { DEFAULT_WORK_DOTS, normalizeWorkDots, type WorkDotPreference } from './workDotMatrixModel'

const STORAGE_KEY = 'oxlyc.work-dot-matrix.v1'
function read(): WorkDotPreference {
  try { return normalizeWorkDots(JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}')) }
  catch { return { ...DEFAULT_WORK_DOTS } }
}
export const useWorkDotPreference = create<WorkDotPreference>(() => read())
export function setWorkDotPreference(patch: Partial<WorkDotPreference>): void {
  const next = normalizeWorkDots({ ...useWorkDotPreference.getState(), ...patch })
  useWorkDotPreference.setState(next)
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(next)) } catch { /* Keep the current session usable. */ }
}
