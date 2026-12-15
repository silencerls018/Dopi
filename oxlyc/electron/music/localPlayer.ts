import { app } from 'electron'
import { spawn } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'
import { requestMusicPipe, type PlayerCommand } from './musicTransport'

// This child is deliberately independent of musicHost.stopMusicWindow().
// Only a user opening the player, a file or a directory may start it.
export async function sendPlayerCommand(command: PlayerCommand) {
  const request = () => requestMusicPipe<{ ok: boolean }>('player', { action: 'player', command }, 3000)
  try {
    return await request()
  } catch (error) {
    if (!['ENOENT', 'ECONNREFUSED'].includes((error as NodeJS.ErrnoException).code || '')) throw error
    if (!['open', 'file', 'folder'].includes(command.action)) return { ok: false, code: 'closed' }
  }

  const env = { ...process.env }
  delete env.OXLYC_MUSIC_PROCESS
  delete env.ELECTRON_RUN_AS_NODE
  const args = app.isPackaged ? ['--local-player'] : [app.getAppPath(), '--local-player']
  const child = spawn(process.execPath, args, { env, stdio: 'ignore', detached: true })
  let failure: Error | undefined
  child.on('error', error => { failure = error })
  child.unref()
  for (let attempt = 0; attempt < 80; attempt++) {
    await delay(125)
    if (failure) throw failure
    try {
      return await request()
    } catch (error) {
      // Never retry a delivered command or a timed out connection.
      if (!['ENOENT', 'ECONNREFUSED'].includes((error as NodeJS.ErrnoException).code || '')) throw error
    }
  }
  return { ok: false, code: 'failed' }
}
