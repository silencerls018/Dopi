import { useState } from 'react'

type WorkspaceView = 'dossier' | 'overview' | 'relations' | 'production'

/** A saved production scene belongs to one project. Character focus is local to the open window. */
export function useDramaNavigation(projectId: string) {
  const storageKey = 'oxlyc:drama-production-scene:' + projectId
  const [productionScene, setProductionScene] = useState(() => {
    try { return localStorage.getItem(storageKey) || '' } catch { return '' }
  })
  const [chosenView, setView] = useState<WorkspaceView>()
  const [relationRole, setRelationRole] = useState('')
  function chooseView(next: WorkspaceView, sceneId = '') {
    setView(next)
    const remember = next === 'production' && sceneId
    if (remember) setProductionScene(sceneId)
    try {
      if (remember) localStorage.setItem(storageKey, sceneId)
      else localStorage.removeItem(storageKey)
    } catch { /* Navigation also works when the browser blocks local storage. */ }
  }
  function openRelations(roleKey = '') {
    setRelationRole(roleKey)
    chooseView('relations')
  }
  return { chosenView, setView, chooseView, productionScene, relationRole, openRelations }
}
