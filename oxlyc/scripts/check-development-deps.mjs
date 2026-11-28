import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { dependencyFingerprint, installedDevkitDependenciesMatch } from './development-dependencies.mjs'

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
try {
  let marker = ''
  try { marker = fs.readFileSync(path.join(appRoot, '../.runtime/oxlyc-dependencies.sha256'), 'utf8').trim() } catch { /* first run */ }
  const require = createRequire(path.join(appRoot, 'package.json'))
  process.exitCode = (marker === dependencyFingerprint(appRoot) || installedDevkitDependenciesMatch(appRoot)) && fs.existsSync(require('electron')) ? 0 : 1
} catch { process.exitCode = 1 }
