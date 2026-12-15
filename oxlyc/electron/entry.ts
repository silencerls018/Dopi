import { app } from 'electron'
import { initializeAppIdentity } from './appIdentity'
import { initializeSystemTlsTrust } from './systemTls'

initializeAppIdentity(app)
initializeSystemTlsTrust()

// The companion must branch before importing the main application's lifecycle.
if (process.argv.includes('--local-player')) {
  // A separate profile and lifecycle keep local playback independent of both
  // the canvas and its music window, including when opened from a shortcut.
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- Branch before the application acquires its single-instance lock.
  require('../resources/music-workbench/local-player/process').start(require('./music/musicTransport'))
} else if (process.env.OXLYC_MUSIC_PROCESS === "1") {
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- Synchronous dispatch before Electron readiness.
  require("./music/musicProcess");
} else {
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- Do not load the main lifecycle in the companion.
  require("./main");
}
