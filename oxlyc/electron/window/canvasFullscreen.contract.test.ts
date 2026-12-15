import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

function source(relativePath: string): string {
  return fs.readFileSync(path.join(process.cwd(), relativePath), 'utf8')
}

describe('canvas native fullscreen contract', () => {
  it('never treats native/media fullscreen notifications as a Tab focus request', () => {
    const shell = source('src/workbench/WorkbenchShell.tsx')
    expect(shell).not.toContain('onFullscreenChanged?.(applyNativeState)')
    expect(shell).not.toContain('getFullscreen().then(applyNativeState)')
    expect(shell).not.toContain('.then(applyCanvasFocusMode)')
    expect(shell).not.toContain('applyCanvasFocusMode(fullscreen)')
    expect(shell).toContain('if (document.fullscreenElement || event.repeat) return')
    // Ignore both the success and failure callbacks when a newer request took over.
    expect(shell.match(/if \(!active \|\| canvasFocusModeRef\.current !== next\) return/g)).toHaveLength(2)
    expect(shell).toContain('applyCanvasFocusMode(!next)')
  })
  it('routes explicit fullscreen state through the sender-owned BrowserWindow', () => {
    const main = source('electron/main.ts')
    expect(main).toContain('ipcMain.handle("oxlyc:window:set-fullscreen"')
    expect(main).toContain('BrowserWindow.fromWebContents(event.sender)')
    expect(main).toContain('win.setFullScreen(fullscreen)')
    expect(main).toContain('win.isFullScreen()')
  })

  it('exposes state reads and lifecycle updates through preload', () => {
    const preload = source('electron/preload.ts')
    const lifecycle = source('electron/window/mainWindowLifecycle.ts')
    expect(preload).toContain('getFullscreen: () => ipcRenderer.invoke("oxlyc:window:get-fullscreen")')
    expect(preload).toContain('ipcRenderer.on("oxlyc:window:fullscreen", listener)')
    expect(lifecycle).toContain('mainWindow.on("enter-full-screen"')
    expect(lifecycle).toContain('mainWindow.on("leave-full-screen"')
    expect(lifecycle).toContain('mainWindow.isMaximized()')
  })

  it('keeps browser builds on the existing focus-mode fallback', () => {
    const shell = source('src/workbench/WorkbenchShell.tsx')
    expect(shell).toContain('if (!isWindows || !desktopWindow?.setFullscreen)')
    expect(shell).toContain('applyCanvasFocusMode(next)')
  })
})
