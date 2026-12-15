import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

/**
 * The editable DOPI install lives outside the Hermes checkout. PM cannot
 * infer its extras from <repo>/venv, so its first plugin transaction would
 * otherwise replace the gateway with a core-only environment. Declare the
 * same baseline as install-hermes-runtime.py through pm.features. Subsequent
 * selections, declined extras and dependency changes belong to Hermes.
 */
export function preparePluginRuntime(home: string, source: string | undefined, env: NodeJS.ProcessEnv) {
  if (!source || !env.OXLYC_HERMES_PYTHON || env.HERMES_RUNTIME_DIR ||
      !existsSync(path.join(source, 'pm', 'features.py'))) return
  let stamp
  try {
    stamp = JSON.parse(readFileSync(path.join(source, 'install-stamp.json'), 'utf8'))
  } catch { return }
  // Signed payloads have their own PM receipt. Never write to the payload,
  // an unrelated developer checkout, or an external package manager's store.
  if (stamp?.source !== 'oxlyc-release' || stamp.updateMechanism !== 'external') return
  const file = path.join(home, 'enabled-features.json')
  mkdirSync(home, { recursive: true })
  try {
    writeFileSync(file, JSON.stringify({ schema: 1, extras: ['mcp', 'messaging'] }) + '\n', { flag: 'wx' })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
  }
}
