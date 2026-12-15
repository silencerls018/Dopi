import { app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { verifyBundledRuntimeFile } from '../../runtime/nodeRuntime'
import { execHermesPython } from './portableRuntimeProcess'
import { resolveManagedHermesLaunch } from './runtimeManager'

const pending = new Map<string, Promise<void>>()

/** A retry after cancellation can arrive while the original import is still finishing. */
export async function prepareCanvasThreadHistory(legacyHome: string, threadHome: string, executionKey: string): Promise<void> {
  const marker = path.join(threadHome, '.oxlyc-canvas-history-v1')
  if (!fs.existsSync(path.join(legacyHome, 'state.db')) || fs.existsSync(marker)) return
  const existing = pending.get(threadHome)
  if (existing) return existing
  const operation = importThreadHistory(legacyHome, threadHome, executionKey, marker)
  pending.set(threadHome, operation)
  try { await operation } finally { pending.delete(threadHome) }
}

async function importThreadHistory(legacyHome: string, threadHome: string, executionKey: string, marker: string): Promise<void> {
  // A deployment may launch the gateway through its CLI while still providing
  // the managed Python explicitly or alongside the CLI in the same virtualenv.
  const cli = process.env.OXLYC_HERMES_EXECUTABLE
  const sibling = cli && path.isAbsolute(cli) ? path.join(path.dirname(cli), process.platform === 'win32' ? 'python.exe' : 'python') : undefined
  const launch = resolveManagedHermesLaunch({ env: { ...process.env, OXLYC_HERMES_EXECUTABLE: undefined,
    OXLYC_HERMES_PYTHON: process.env.OXLYC_HERMES_PYTHON || (sibling && fs.existsSync(sibling) ? sibling : undefined) } })
  if (!launch) throw new Error('恢复既有画布聊天需要 Hermes Python 运行时。')
  const script = path.join(app.getAppPath(), 'resources', 'hermes-native-bots', 'prepare_home.py')
    .replace(/app\.asar([\\/])/, 'app.asar.unpacked$1')
  verifyBundledRuntimeFile(script)
  await execHermesPython(launch.command, ['-B', script, '--canvas-thread', legacyHome, threadHome, executionKey], {
    cwd: launch.cwd, windowsHide: true, timeout: 120_000, maxBuffer: 1024 * 1024,
    env: { ...process.env, HERMES_HOME: threadHome, PYTHONUTF8: '1',
      PYTHONPATH: [launch.pythonPathEntry, process.env.PYTHONPATH].filter(Boolean).join(path.delimiter) },
  })
  // Native import is transactional and skips existing IDs if the process exited before this marker.
  fs.writeFileSync(marker, executionKey, { mode: 0o600 })
}
