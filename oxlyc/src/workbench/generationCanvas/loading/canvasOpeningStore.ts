import { create } from 'zustand'
import { LOADING_PALETTES } from './progressPresets'

let bag: number[] = []
let previous = -1
export function nextCanvasLoadingStyle(): number {
  if (!bag.length) {
    bag = Array.from({ length: LOADING_PALETTES.length }, (_, index) => index)
    for (let i = bag.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1))
      ;[bag[i], bag[j]] = [bag[j], bag[i]]
    }
    if (bag[bag.length - 1] === previous) [bag[0], bag[bag.length - 1]] = [bag[bag.length - 1], bag[0]]
  }
  previous = bag.pop()!
  return previous
}

// Ephemeral UI state: never persisted into a project or its undo history.
export const useCanvasOpeningStore = create(() => ({ reading: false, request: 0, style: 0, projectId: '', deferProgress: false }))

export function beginCanvasProjectOpening(projectId: string, currentProjectId?: string | null): () => void {
  const request = useCanvasOpeningStore.getState().request + 1
  // Capture this before hydration replaces the live project id. Only the visual is deferred.
  const deferProgress = Boolean(currentProjectId && currentProjectId !== projectId)
  useCanvasOpeningStore.setState({ reading: true, request, projectId, style: nextCanvasLoadingStyle(), deferProgress })
  return () => {
    if (useCanvasOpeningStore.getState().request === request) useCanvasOpeningStore.setState({ reading: false })
  }
}
