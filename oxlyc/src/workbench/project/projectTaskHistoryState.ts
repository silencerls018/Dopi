import { create } from 'zustand'

// Epochs discard already-fetched pre-reset results before they can rehydrate prompts or deliver to canvas.
export const useProjectTaskHistoryState = create<{
  epochs: Record<string, number>
  cutoffs: Record<string, number>
  resettingProjectId: string | null
}>(() => ({ epochs: {}, cutoffs: {}, resettingProjectId: null }))

export function beginProjectTaskReset(projectId: string): void {
  useProjectTaskHistoryState.setState((state) => ({
    resettingProjectId: projectId,
    epochs: { ...state.epochs, [projectId]: (state.epochs[projectId] ?? 0) + 1 },
  }))
}

export function finishProjectTaskReset(projectId: string, resetAt?: number): void {
  useProjectTaskHistoryState.setState((state) => ({
    resettingProjectId: null,
    epochs: { ...state.epochs, [projectId]: (state.epochs[projectId] ?? 0) + 1 },
    cutoffs: resetAt ? { ...state.cutoffs, [projectId]: resetAt } : state.cutoffs,
  }))
}
