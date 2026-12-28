import { BrowserWindow, screen, type BrowserWindowConstructorOptions, type WebContents } from 'electron'
import { uiText } from '../i18n/uiText'

const children = new WeakMap<WebContents, BrowserWindow>()

export function dramaDialogParent(sender: WebContents) {
  const library = children.get(sender)
  return library?.isFocused() ? library : BrowserWindow.fromWebContents(sender)
}

export function createDramaWindowController(main: BrowserWindow) {
  let size = { width: 1280, height: 860 }
  const sender = main.webContents
  let previousThrottling = true
  // Its document is owned by the canvas renderer. A new opener document cannot adopt the old portal.
  const closeLibrary = () => {
    const win = children.get(sender)
    if (win && !win.isDestroyed()) win.close()
  }
  sender.on('did-start-navigation', details => {
    if (details.isMainFrame && !details.isSameDocument) closeLibrary()
  })
  sender.on('render-process-gone', closeLibrary)
  main.once('closed', closeLibrary)
  sender.ipc.on('oxlyc:drama-assets:close-library-window', event => {
    if (event.senderFrame === sender.mainFrame) closeLibrary()
  })
  sender.ipc.on('oxlyc:drama-assets:focus-window', (event, target) => {
    if (event.senderFrame !== sender.mainFrame) return
    const win = target === 'canvas' ? main : target === 'library' ? children.get(sender) : undefined
    if (!win || win.isDestroyed()) return
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
  })
  return {
    options(): BrowserWindowConstructorOptions {
      const area = screen.getDisplayMatching(main.getBounds()).workArea
      return {
        show: false, frame: true, skipTaskbar: false, autoHideMenuBar: true, title: uiText('projectAssetLibrary'),
        width: Math.min(size.width, area.width), height: Math.min(size.height, area.height),
        minWidth: 460, minHeight: 360, backgroundColor: '#151719',
        webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, backgroundThrottling: false },
      }
    },
    attach(child: BrowserWindow) {
      // The opener owns React and the project stores even while its window is minimized.
      if (!children.has(sender)) previousThrottling = sender.getBackgroundThrottling()
      sender.setBackgroundThrottling(false)
      children.set(sender, child)
      const notifyOwner = () => {
        if (!sender.isDestroyed()) sender.send('oxlyc:drama-assets:window-changed')
      }
      child.webContents.on('did-finish-load', () => {
        if (children.get(sender) === child) notifyOwner()
      })
      child.on('resize', () => {
        const { width, height } = child.getNormalBounds()
        size = { width, height }
      })
      child.once('closed', () => {
        if (children.get(sender) !== child) return
        children.delete(sender)
        if (!sender.isDestroyed()) sender.setBackgroundThrottling(previousThrottling)
        notifyOwner()
      })
    },
  }
}
