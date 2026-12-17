import { screen, type BrowserWindow, type IpcMainInvokeEvent } from 'electron'
import { isInterfaceScale, readInterfaceScale, resolveInterfaceScale, saveInterfaceScale } from '../settings/interfaceScale'
import type { InterfaceScaleState } from '../shared/interfaceScale'
import { installAppPageZoomGuard } from '../windowInput'

let preference: Pick<InterfaceScaleState, 'value' | 'showWelcome'>

export function initializeInterfaceScale(): void {
  preference = readInterfaceScale()
  // Isolated workflow tests start with empty profiles. Only onboarding tests want the welcome screen.
  if (process.env.OXLYC_E2E === '1' && process.env.OXLYC_E2E_FIRST_RUN !== '1') preference.showWelcome = false
}

function applyScale(win: BrowserWindow, requested: typeof preference): InterfaceScaleState {
  const display = screen.getDisplayMatching(win.getBounds())
  const state = resolveInterfaceScale(requested, display.scaleFactor, win.getContentSize())
  const factor = state.appliedPercent / state.systemPercent
  const contents = win.webContents
  if (Math.abs(contents.getZoomFactor() - factor) > 0.0001) contents.setZoomFactor(factor)
  return state
}

export function installInterfaceScale(main: BrowserWindow): void {
  const contents = main.webContents
  const refreshChildren = new Set<() => void>()
  // Preview belongs to this window only. Reloading or recreating it restores the committed value.
  let requested = preference
  let state = applyScale(main, requested)

  const refresh = () => {
    if (main.isDestroyed() || contents.isDestroyed()) return
    const next = applyScale(main, requested)
    if (state.value === next.value && state.showWelcome === next.showWelcome &&
        state.systemPercent === next.systemPercent && state.appliedPercent === next.appliedPercent &&
        state.choices.length === next.choices.length) return
    state = next
    contents.send('oxlyc:settings:interface-scale-changed', state)
  }
  const update = (event: IpcMainInvokeEvent, value: unknown, commit: boolean) => {
    if (event.senderFrame !== contents.mainFrame || !isInterfaceScale(value)) throw new Error('Invalid interface scale')
    if (commit) {
      saveInterfaceScale(value)
      preference = { value, showWelcome: false }
    }
    requested = { ...preference, value }
    refresh()
    for (const refreshChild of refreshChildren) refreshChild()
    return state
  }
  contents.ipc.handle('oxlyc:settings:interface-scale-get', () => state)
  contents.ipc.handle('oxlyc:settings:interface-scale-set', (event, value) => update(event, value, true))
  contents.ipc.handle('oxlyc:settings:interface-scale-preview', (event, value) => update(event, value, false))
  contents.on('did-navigate', () => {
    requested = preference
    refresh()
  })
  installAppPageZoomGuard(contents, refresh)
  main.on('move', refresh)
  main.on('resize', refresh)
  screen.on('display-metrics-changed', refresh)
  main.once('closed', () => screen.removeListener('display-metrics-changed', refresh))

  // These are the workbench's two React portals. Leave provider, login and media windows alone.
  contents.on('did-create-window', (child, { frameName }) => {
    if (frameName !== 'oxlyc-drama-library' && !frameName.startsWith('oxlyc-cthink-')) return
    const refreshChild = () => {
      if (!child.isDestroyed() && !child.webContents.isDestroyed()) applyScale(child, requested)
    }
    refreshChildren.add(refreshChild)
    installAppPageZoomGuard(child.webContents, refreshChild)
    child.on('move', refreshChild)
    child.on('resize', refreshChild)
    screen.on('display-metrics-changed', refreshChild)
    child.once('closed', () => {
      refreshChildren.delete(refreshChild)
      screen.removeListener('display-metrics-changed', refreshChild)
    })
  })
}
