import { Menu, type BrowserWindow } from 'electron'
import { uiText } from '../i18n/uiText'

/** Native editing keeps the focused field's selection, undo stack and paste handlers. */
export function installTextEditMenu(window: BrowserWindow): void {
  const contents = window.webContents
  contents.on('context-menu', (event, params) => {
    // Rich editors, embedded frames and the canvas have their own context menus.
    if (!params.isEditable || params.frame !== contents.mainFrame || params.formControlType === 'none') return

    event.preventDefault()
    const flags = params.editFlags
    Menu.buildFromTemplate([
      { role: 'undo', label: uiText('undo'), enabled: flags.canUndo },
      { role: 'redo', label: uiText('redo'), enabled: flags.canRedo },
      { type: 'separator' },
      { role: 'cut', label: uiText('cut'), enabled: flags.canCut },
      { role: 'copy', label: uiText('copy'), enabled: flags.canCopy },
      { role: 'paste', label: uiText('editPaste'), enabled: flags.canPaste },
      { role: 'delete', label: uiText('delete'), enabled: flags.canDelete },
      { type: 'separator' },
      { role: 'selectAll', label: uiText('selectAll'), enabled: flags.canSelectAll },
    ]).popup({ window, x: params.x, y: params.y })
  })
}
