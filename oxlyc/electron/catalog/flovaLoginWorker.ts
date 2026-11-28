// Dedicated Electron utility entry; keeps node-pty on Electron's native ABI.
import { spawn, type IPty } from 'node-pty'

const state: { terminal?: IPty; finished: boolean } = { finished: false }
const timeoutMs = Number(process.argv[3])
const stop = () => {
  if (state.finished) return
  state.finished = true
  // This PTY owns only the CLI (--no-browser). Stop it and close the pseudoconsole handles.
  try { if (state.terminal) process.kill(state.terminal.pid) } catch { /* Already exited. */ }
  try { state.terminal?.kill() } catch { /* Already closed. */ }
  process.exit(1)
}
if (!process.parentPort) stop()
process.parentPort.on('message', event => { if (event.data?.action === 'stop') stop() })
const parentPid = Number(process.argv[4])
if (!Number.isSafeInteger(parentPid) || parentPid <= 0) stop()
// A lost host must not leave an interactive login waiting indefinitely.
setInterval(() => { try { process.kill(parentPid, 0) } catch { stop() } }, 2000).unref()
process.once('SIGTERM', stop)
process.stdout.on('error', stop)
process.on('uncaughtException', stop)
if (!process.argv[2] || !Number.isFinite(timeoutMs) || timeoutMs <= 0) stop()
setTimeout(stop, timeoutMs).unref()
const terminal = state.terminal = spawn(process.argv[2], ['auth', 'login', '--no-browser', '--no-color', '--timeout', String(Math.max(1, Math.floor(timeoutMs / 1000) - 10))], {
  cwd: process.cwd(), env: process.env, name: 'dumb', cols: 4096, rows: 24,
})
terminal.onData(chunk => process.stdout.write(chunk))
terminal.onExit(({ exitCode }) => {
  state.finished = true
  try { terminal.kill() } catch { /* Already closed. */ }
  // Flush the final JSON before exiting; process exit also releases native worker threads.
  process.stdout.write('', () => process.exit(exitCode ?? 1))
})
