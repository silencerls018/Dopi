import path from 'node:path'
import { app, utilityProcess } from 'electron'
import { utilityWorkerEnvironment } from '../runtime/nodeRuntime'

/** Own the native PTY in a short-lived helper, so its workers cannot outlive a login. */
export function spawnFlovaLogin(binary: string, options: { cwd: string; env: NodeJS.ProcessEnv; timeoutMs: number }) {
  const child = utilityProcess.fork(path.join(__dirname, 'flovaLoginWorker.js'), [binary, String(options.timeoutMs), String(process.pid)], {
    cwd: options.cwd, env: utilityWorkerEnvironment(options.env), serviceName: 'Dopi Flova login',
    stdio: ['ignore', 'pipe', 'ignore'],
  })
  const stdout = child.stdout!
  let closed = false, stopping = false, killTimer: NodeJS.Timeout | undefined
  const drained = new Promise<void>(resolve => {
    stdout.once('end', resolve); stdout.once('close', resolve); stdout.once('error', resolve)
  })
  const completion = new Promise<number>(resolve => child.once('exit', code => {
    closed = true; clearTimeout(killTimer); app.removeListener('before-quit', onQuit)
    void drained.then(() => resolve(code))
  }))
  const kill = () => {
    if (!closed && !stopping) {
      stopping = true
      // UtilityProcess has no stdin. The parent port keeps orderly PTY cleanup.
      try { child.postMessage({ action: 'stop' }) } catch { /* Already exiting. */ }
      killTimer = setTimeout(() => { if (!closed) child.kill() }, 1500)
      killTimer.unref()
    }
    return completion.then(() => undefined)
  }
  const onQuit = () => { void kill() }
  app.once('before-quit', onQuit)
  return {
    onData: (callback: (data: string) => void) => { stdout.setEncoding('utf8'); stdout.on('data', callback) },
    onExit: (callback: (event: { exitCode: number }) => void) => { void completion.then(code => callback({ exitCode: code })) },
    onError: (callback: () => void) => child.once('error', callback),
    kill,
  }
}
