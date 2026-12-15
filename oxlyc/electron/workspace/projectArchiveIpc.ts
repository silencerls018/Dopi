import { dialog, ipcMain } from 'electron'
import path from 'node:path'
import { fileStem } from '../assets/managedMedia'
import { desktopT } from '../i18n'
import { writeProjectArchive } from '../projects/projectArchive'
import { projectDirById } from '../projects/repository'
import { withProjectOperation } from '../projects/projectResetGuard'
import { getWorkspaceRepositoryDeps } from '../runtimePaths'
import { importProjectArchive, openProjectFolder } from './projectTransfer'
import { readWorkspaceManifestSummary } from './workspaceManifest'

async function confirmExisting(rootPath: string) {
  const result = await dialog.showMessageBox({
    type: 'question',
    message: desktopT('workspace.duplicateTitle'),
    detail: desktopT('workspace.duplicateDetail', { path: rootPath }),
    buttons: [desktopT('common.cancel'), desktopT('workspace.openExisting')],
    cancelId: 0,
    defaultId: 1,
  })
  return result.response === 1
}

export function openProjectArchivePath(zipPath: string) {
  return importProjectArchive(zipPath, getWorkspaceRepositoryDeps(), confirmExisting)
}

export function openProjectFolderPath(rootPath: string) {
  return openProjectFolder(rootPath, getWorkspaceRepositoryDeps(), confirmExisting)
}

export function registerProjectArchiveIpc() {
  const filters = () => [{ name: desktopT('workspace.packageFilter'), extensions: ['zip'] }]
  ipcMain.handle('oxlyc:workspace:open-archive', async () => {
    const result = await dialog.showOpenDialog({ title: desktopT('workspace.openPackage'), filters: filters(), properties: ['openFile'] })
    return result.canceled || !result.filePaths[0] ? null : openProjectArchivePath(result.filePaths[0])
  })
  ipcMain.handle('oxlyc:workspace:export-archive', async (_event, id: unknown) => {
    if (typeof id !== 'string') throw new Error(desktopT('workspace.projectUnavailable'))
    const root = projectDirById(id)
    if (!root) throw new Error(desktopT('workspace.projectUnavailable'))
    const projectName = readWorkspaceManifestSummary(root)?.name || path.basename(root)
    const result = await dialog.showSaveDialog({
      title: desktopT('workspace.exportPackage'),
      defaultPath: path.join(path.dirname(root), fileStem(projectName) + '.zip'), filters: filters(),
    })
    if (result.canceled || !result.filePath) return null
    const destination = result.filePath
    await withProjectOperation(id, async () => {
      const current = projectDirById(id)
      if (!current) throw new Error(desktopT('workspace.projectUnavailable'))
      await writeProjectArchive(current, destination)
    })
    return destination
  })
}
