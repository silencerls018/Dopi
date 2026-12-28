import { useSyncExternalStore } from 'react'
import { readWindowUrlParam } from '../windowUrlParam'

export function currentProject(): string {
  const id = readWindowUrlParam('projectId')
  return id === 'local' ? '' : id
}

function subscribeToProject(refresh: () => void): () => void {
  window.addEventListener('hashchange', refresh)
  window.addEventListener('popstate', refresh)
  return () => {
    window.removeEventListener('hashchange', refresh)
    window.removeEventListener('popstate', refresh)
  }
}

export function useSettingsProject(): string {
  return useSyncExternalStore(subscribeToProject, currentProject, currentProject)
}
