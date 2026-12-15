import { create } from 'zustand'

type Request = { name: string }
const useRequests = create<{ pending: Map<string, Request> }>(() => ({ pending: new Map() }))

export function usePendingProjectName(projectId: string): string | undefined {
  return useRequests(state => state.pending.get(projectId)?.name)
}

/** The library card and the title bar share the most recent confirmed edit. */
export function beginProjectRename(projectId: string, name: string): () => boolean {
  const request = { name }
  useRequests.setState(state => ({ pending: new Map(state.pending).set(projectId, request) }))
  return () => {
    const current = useRequests.getState().pending
    if (current.get(projectId) !== request) return false
    const pending = new Map(current)
    pending.delete(projectId)
    useRequests.setState({ pending })
    return true
  }
}
