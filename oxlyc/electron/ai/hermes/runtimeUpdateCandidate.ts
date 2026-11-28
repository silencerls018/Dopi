import { execFile } from 'node:child_process'
import { existsSync, promises as fs } from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import { hermesRuntimeUpdateMarkerPath } from './runtimeUpdateMarker'

const execute = promisify(execFile)

export function hermesRuntimeInstallerPath(): string {
  const bundled = process.resourcesPath && path.join(process.resourcesPath, 'hermes-runtime-install/install-hermes-runtime.py')
  return bundled && existsSync(bundled) ? bundled : path.resolve(__dirname, '../../../scripts/install-hermes-runtime.py')
}

/** Install candidate dependencies separately; a failed preflight never mutates the live venv. */
export async function prepareHermesUpdateCandidate(python: string, source: string): Promise<{ python: string; dispose: () => Promise<void> }> {
  const parent = path.dirname(path.dirname(hermesRuntimeUpdateMarkerPath(python)))
  const root = await fs.mkdtemp(path.join(parent, 'hermes-candidate-'))
  const candidate = path.join(root, process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python')
  const dispose = () => fs.rm(root, { recursive: true, force: true })
  const options = { windowsHide: true, timeout: 1_800_000, maxBuffer: 8 * 1024 * 1024,
    env: { ...process.env, PYTHONUTF8: '1', PIP_NO_INPUT: '1', PIP_DEFAULT_TIMEOUT: '30', PIP_RETRIES: '2' } }
  try {
    await execute(python, ['-m', 'venv', root], options)
    await execute(candidate, ['-B', hermesRuntimeInstallerPath(), source, root], options)
    return { python: candidate, dispose }
  } catch (error) {
    await dispose().catch(() => undefined)
    throw error
  }
}
