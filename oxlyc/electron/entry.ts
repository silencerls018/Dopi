import { app } from 'electron'
import { initializeAppIdentity } from './appIdentity'
import { initializeSystemTlsTrust } from './systemTls'

initializeAppIdentity(app)
initializeSystemTlsTrust()

// The companion must branch before importing the main application's lifecycle.
if (process.env.OXLYC_MUSIC_PROCESS === "1") {
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- Synchronous dispatch before Electron readiness.
  require("./music/musicProcess");
} else {
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- Do not load the main lifecycle in the companion.
  require("./main");
}
