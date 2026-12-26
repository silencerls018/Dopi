import { ipcRenderer } from 'electron'
import type { PackageSelection } from '../shared/projectPackage'

export const workspaceBridge = {
  previewArchive: (projectId: string) => ipcRenderer.invoke("oxlyc:workspace:preview-archive", projectId),
  exportArchive: (projectId: string, selection: PackageSelection) =>
    ipcRenderer.invoke("oxlyc:workspace:export-archive", projectId, selection),
  openArchive: () => ipcRenderer.invoke("oxlyc:workspace:open-archive"),
  selectFolder: (purpose?: 'project-parent') => ipcRenderer.invoke("oxlyc:workspace:select-folder", purpose),
  openFolder: (payload: unknown) => ipcRenderer.invoke("oxlyc:workspace:open-folder", payload),
  listFiles: (payload: unknown) => ipcRenderer.invoke("oxlyc:workspace:list-files", payload),
  revealFile: (payload: unknown) => ipcRenderer.invoke("oxlyc:workspace:reveal-file", payload),
  assistantFile: (payload: unknown) => ipcRenderer.invoke("oxlyc:workspace:assistant-file", payload),
  pendingAssistantFile: (payload: unknown) => ipcRenderer.invoke("oxlyc:workspace:pending-assistant-file", payload),
  deleteFiles: (payload: unknown) => ipcRenderer.invoke("oxlyc:workspace:delete-files", payload),
  revealProjectFolder: (payload: unknown) => ipcRenderer.invoke("oxlyc:workspace:reveal-project-folder", payload),
  ensureSceneFolder: (payload: unknown) => ipcRenderer.invoke("oxlyc:workspace:scene-folder-ensure", payload),
  activateSceneFolder: (payload: unknown) => ipcRenderer.invoke("oxlyc:workspace:scene-folder-activate", payload),
  revealSceneFolder: (payload: unknown) => ipcRenderer.invoke("oxlyc:workspace:scene-folder-reveal", payload),
  renameSceneFolder: (payload: unknown) => ipcRenderer.invoke("oxlyc:workspace:scene-folder-rename", payload),
  deleteSceneFolder: (payload: unknown) => ipcRenderer.invoke("oxlyc:workspace:scene-folder-delete", payload),
}
