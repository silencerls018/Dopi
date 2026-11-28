import fs from 'node:fs'
import path from 'node:path'
import type { App } from 'electron'

/** Display branding must not relocate the existing account, session and project profile. */
export function initializeAppIdentity(app: Pick<App, 'commandLine' | 'getName' | 'getPath' | 'setPath' | 'setName' | 'setAboutPanelOptions'>, env = process.env): void {
  // V8's dedicated launcher selects this identity before importing the entry.
  // Preserve its device keys and profile instead of redirecting it into V7 data.
  const name = app.getName() === 'oxlyc-v8' ? 'oxlyc-v8' : 'oxlyc'
  const userData = path.resolve(env.OXLYC_ELECTRON_USER_DATA_DIR?.trim()
    || app.commandLine.getSwitchValue('user-data-dir')
    || path.join(app.getPath('appData'), name))
  // Electron requires an existing directory, including on a fresh installation.
  fs.mkdirSync(userData, { recursive: true })
  app.setPath('userData', userData)
  app.setPath('sessionData', userData)
  // macOS/Linux safeStorage keychain identity also depends on the internal name.
  app.setName(name)
  app.setAboutPanelOptions({ applicationName: name === 'oxlyc-v8' ? 'Dopi V8' : 'Dopi' })
}
