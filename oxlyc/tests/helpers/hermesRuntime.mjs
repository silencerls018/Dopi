import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { selectedRuntime } from '../../scripts/hermes-runtime-setup.mjs'

/** Resolve exactly the source/interpreter pair used by desktop bootstrap.
 * Missing dependencies fail with setup guidance instead of skipping contracts. */
export function hermesTestRuntime() {
  const bundleRoot = fileURLToPath(new URL('../../../', import.meta.url))
  const selected = selectedRuntime(bundleRoot)
  const python = process.env.OXLYC_HERMES_PYTHON || selected.python
  const sourceRoot = process.env.OXLYC_HERMES_SOURCE_DIR || selected.sourceRoot
  if (!fs.existsSync(python) || !fs.existsSync(path.join(sourceRoot, 'hermes_constants.py'))) {
    throw new Error(`Hermes contract tests require the selected runtime. Run pnpm start to prepare it, or set OXLYC_HERMES_PYTHON and OXLYC_HERMES_SOURCE_DIR. Missing pair: ${python}; ${sourceRoot}`)
  }
  return { python, sourceRoot, bundleRoot,
    env: { ...process.env, PYTHONPATH: sourceRoot, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8', HERMES_DISABLE_LAZY_INSTALLS: '1' },
  }
}
