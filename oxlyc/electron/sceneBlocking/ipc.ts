import { BrowserWindow, ipcMain } from 'electron'
import { projectDirById } from '../projects/repository'
import type { SceneBlockingAdopt, SceneBlockingChange, SceneBlockingLookup, SceneBlockingSave, ShotReferenceBatch } from '../shared/sceneBlocking'
import { adoptSceneBlockingImage, inspectSceneBlocking, listSceneBlocking, projectBlockingImageUrls, saveSceneBlocking, sceneBlockingEvents } from './store'
import { inspectEditorScene, inspectSceneForShot, inspectScenesForShots } from './prepare'

function projectRoot(projectId: string) {
  const root = typeof projectId === 'string' && projectDirById(projectId)
  if (!root) throw new Error('找不到当前项目目录。')
  return root
}

export function registerSceneBlockingIpc(): void {
  ipcMain.handle('oxlyc:scene-blocking:list', (_e, q: { projectId: string }) => listSceneBlocking(projectRoot(q?.projectId), q.projectId))
  ipcMain.handle('oxlyc:scene-blocking:diagram-urls', (_e, q: { projectId: string }) => projectBlockingImageUrls(projectRoot(q?.projectId), q.projectId))
  ipcMain.handle('oxlyc:scene-blocking:inspect', (_e, q: SceneBlockingLookup) => inspectSceneBlocking(projectRoot(q?.projectId), q))
  ipcMain.handle('oxlyc:scene-blocking:inspect-shot', (_e, q: SceneBlockingLookup) => inspectSceneForShot(projectRoot(q?.projectId), q))
  ipcMain.handle('oxlyc:scene-blocking:inspect-shots', (_e, q: ShotReferenceBatch) => inspectScenesForShots(projectRoot(q?.projectId), q))
  ipcMain.handle('oxlyc:scene-blocking:inspect-editor', (_e, q: SceneBlockingLookup) => inspectEditorScene(projectRoot(q?.projectId), q))
  ipcMain.handle('oxlyc:scene-blocking:save', (_e, q: SceneBlockingSave) => saveSceneBlocking(projectRoot(q?.projectId), q))
  ipcMain.handle('oxlyc:scene-blocking:adopt', (_e, q: SceneBlockingAdopt) => adoptSceneBlockingImage(projectRoot(q?.projectId), q))
  sceneBlockingEvents.on('changed', (change: SceneBlockingChange) => {
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed() && !window.webContents.isDestroyed()) window.webContents.send('oxlyc:scene-blocking:changed', change)
    }
  })
}
