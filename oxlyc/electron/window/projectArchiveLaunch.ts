import { app, dialog } from 'electron'
import path from 'node:path'
import { getMainWindow } from '../mainWindowRegistry'
import { createWindow } from './mainWindowLifecycle'

/** OS file-open events can precede both app readiness and the first renderer. */
export function listenForProjectArchives(): () => void {
  let windowReady!: () => void
  let queue = new Promise<void>(resolve => { windowReady = resolve })
  const pending = new Set<string>()
  const enqueue = (file: string) => {
    if (pending.has(file)) return
    pending.add(file)
    queue = queue.then(async () => {
      const window = getMainWindow() ?? await createWindow()
      const { openProjectArchivePath } = await import('../workspace/projectArchiveIpc')
      const project = await openProjectArchivePath(file)
      if (!project) return
      const target = window.isDestroyed() ? getMainWindow() ?? await createWindow() : window
      const hash = '/studio?projectId=' + encodeURIComponent(project.id)
      await target.webContents.executeJavaScript('location.hash = ' + JSON.stringify(hash))
      if (target.isMinimized()) target.restore()
      target.focus()
    }).catch(error => {
      dialog.showErrorBox(app.getName(), error instanceof Error ? error.message : String(error))
    }).finally(() => pending.delete(file))
  }
  const fromArgs = (args: string[], cwd: string) => {
    for (const arg of args.slice(1)) {
      if (!arg.startsWith('-') && path.extname(arg).toLowerCase() === '.zip') enqueue(path.resolve(cwd, arg))
    }
  }
  app.on('open-file', (event, file) => {
    if (path.extname(file).toLowerCase() !== '.zip') return
    event.preventDefault()
    enqueue(path.resolve(file))
  })
  app.on('second-instance', (_event, args, cwd) => fromArgs(args, cwd))
  fromArgs(process.argv, process.cwd())
  return windowReady
}
