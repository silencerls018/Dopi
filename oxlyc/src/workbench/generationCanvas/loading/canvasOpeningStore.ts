import { create } from 'zustand'

let bag: number[] = []
let previous = -1
export function nextCanvasLoadingStyle(): number {
  if (!bag.length) {
    bag = Array.from({ length: 10 }, (_, index) => index)
    for (let i = bag.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1))
      ;[bag[i], bag[j]] = [bag[j], bag[i]]
    }
    if (bag[9] === previous) [bag[0], bag[9]] = [bag[9], bag[0]]
  }
  previous = bag.pop()!
  return previous
}

// Ephemeral UI state: never persisted into a project or its undo history.
export const useCanvasOpeningStore = create(() => ({ reading: false, request: 0, style: 0, projectId: '' }))

export function beginCanvasProjectOpening(projectId: string): () => void {
  const request = useCanvasOpeningStore.getState().request + 1
  useCanvasOpeningStore.setState({ reading: true, request, projectId, style: nextCanvasLoadingStyle() })
  return () => {
    if (useCanvasOpeningStore.getState().request === request) useCanvasOpeningStore.setState({ reading: false })
  }
}
