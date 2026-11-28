import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

const fields = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies', 'peerDependenciesMeta', 'overrides', 'resolutions', 'pnpm', 'packageManager', 'engines', 'os', 'cpu']
const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value
const sha = value => createHash('sha256').update(value).digest('hex')
const normalized = file => fs.readFileSync(file, 'utf8').replaceAll('\r\n', '\n')

export function dependencyManifestHash(appRoot) {
  const pkg = JSON.parse(fs.readFileSync(path.join(appRoot, 'package.json'), 'utf8'))
  const manifest = Object.fromEntries(fields.filter(key => key in pkg).map(key => [key, pkg[key]]))
  manifest.installScripts = Object.fromEntries(['preinstall', 'install', 'postinstall', 'prepare'].filter(key => pkg.scripts?.[key]).map(key => [key, pkg.scripts[key]]))
  return sha(JSON.stringify(canonical(manifest)))
}

export function dependencyFingerprint(appRoot) {
  return sha(`${dependencyManifestHash(appRoot)}\0${normalized(path.join(appRoot, 'pnpm-lock.yaml'))}`)
}

export function devkitDependenciesMatch(root) {
  const release = JSON.parse(fs.readFileSync(path.join(root, 'devkit-release.json'), 'utf8'))
  const appRoot = path.join(root, 'oxlyc')
  const manifestMatches = release.dependencyManifestSha256
    ? dependencyManifestHash(appRoot) === release.dependencyManifestSha256
    : sha(normalized(path.join(appRoot, 'package.json'))) === release.packageNormalizedSha256
  return manifestMatches && sha(normalized(path.join(appRoot, 'pnpm-lock.yaml'))) === release.lockNormalizedSha256
}

// An old marker may cover the same installed dependencies before a packaging-only edit.
// Reuse only with both the published manifest and the actual installed lock verified.
export function installedDevkitDependenciesMatch(appRoot) {
  try {
    if (!devkitDependenciesMatch(path.dirname(appRoot))) return false
    if (normalized(path.join(appRoot, 'node_modules/.pnpm/lock.yaml')) !== normalized(path.join(appRoot, 'pnpm-lock.yaml'))) return false
    const pkg = JSON.parse(fs.readFileSync(path.join(appRoot, 'package.json'), 'utf8'))
    return Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).every(name => fs.existsSync(path.join(appRoot, 'node_modules', name, 'package.json')))
  } catch { return false }
}

// Never let pnpm mutate the verified archive's node_modules through an old junction
// when switching to a branch with different dependencies. Preserve the link for rollback.
export function preserveDevkitModulesBeforeInstall(appRoot, kit) {
  if (!kit) return
  const modules = path.join(appRoot, 'node_modules')
  try { if (!fs.lstatSync(modules).isSymbolicLink()) return } catch { return }
  const target = fs.realpathSync(modules)
  const kitRoot = fs.realpathSync(kit)
  const relative = path.relative(kitRoot, target)
  if (relative.startsWith('..') || path.isAbsolute(relative)) return
  const runtime = path.resolve(appRoot, '../.runtime')
  fs.mkdirSync(runtime, { recursive: true })
  fs.renameSync(modules, path.join(runtime, `preserved-app-modules-${Date.now()}-${process.pid}`))
}

export function resolveElectronExecutable(appRoot) {
  // A fresh resolver avoids Node retaining the old junction target after installation.
  const result = spawnSync(process.execPath, ['-e', 'process.stdout.write(require("electron"))'], {
    cwd: appRoot, encoding: 'utf8', windowsHide: true, timeout: 20000,
  })
  if (result.status !== 0 || !result.stdout.trim()) throw new Error('Electron binary is not installed')
  return result.stdout.trim()
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv[2] === '--compatible') process.exitCode = devkitDependenciesMatch(process.argv[3]) ? 0 : 1
    else if (process.argv[2] === '--manifest') console.log(dependencyManifestHash(process.argv[3]))
    else throw new Error('Unknown dependency check')
  } catch (error) { console.error(error.message); process.exitCode = 2 }
}
