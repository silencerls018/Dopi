import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { afterEach, it, expect } from 'vitest'
import { dependencyManifestHash, dependencyFingerprint, devkitDependenciesMatch, installedDevkitDependenciesMatch, preserveDevkitModulesBeforeInstall, resolveElectronExecutable } from './development-dependencies.mjs'

const roots = []
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }) })
function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi-dependency-check-'))
  roots.push(root)
  const app = path.join(root, 'oxlyc')
  fs.mkdirSync(app)
  const pkg = { dependencies: { example: '1.0.0' }, scripts: { postinstall: 'node install.cjs', build: 'old' } }
  const write = () => fs.writeFileSync(path.join(app, 'package.json'), JSON.stringify(pkg))
  write()
  fs.writeFileSync(path.join(app, 'pnpm-lock.yaml'), 'original\n')
  fs.writeFileSync(path.join(root, 'devkit-release.json'), JSON.stringify({ dependencyManifestSha256: dependencyManifestHash(app), lockNormalizedSha256: createHash('sha256').update('original\n').digest('hex') }))
  return { root, app, pkg, write }
}
it('reuses a published devkit across version, packaging, formatting and build-script changes', () => {
  const { root, app, pkg, write } = fixture()
  const before = dependencyFingerprint(app)
  pkg.version = '9.9.9'; pkg.build = { files: ['new'] }; pkg.scripts.build = 'new'; write()
  fs.writeFileSync(path.join(app, 'pnpm-lock.yaml'), 'original\r\n')
  expect(dependencyFingerprint(app)).toBe(before)
  expect(devkitDependenciesMatch(root)).toBe(true)
})
it('rejects branch additions, changed lock content and changed install hooks', () => {
  const { root, app, pkg, write } = fixture()
  pkg.devDependencies = { obfuscator: '4.2.1' }; write()
  expect(devkitDependenciesMatch(root)).toBe(false)
  delete pkg.devDependencies; pkg.scripts.postinstall = 'different'; write()
  expect(devkitDependenciesMatch(root)).toBe(false)
  pkg.scripts.postinstall = 'node install.cjs'; write()
  fs.writeFileSync(path.join(app, 'pnpm-lock.yaml'), 'different')
  expect(devkitDependenciesMatch(root)).toBe(false)
})
it('does not trust a stale marker or incomplete module tree when reusing existing dependencies', () => {
  const { app } = fixture()
  const modules = path.join(app, 'node_modules')
  fs.mkdirSync(path.join(modules, '.pnpm'), { recursive: true })
  fs.writeFileSync(path.join(modules, '.pnpm/lock.yaml'), 'original\n')
  expect(installedDevkitDependenciesMatch(app)).toBe(false)
  fs.mkdirSync(path.join(modules, 'example'))
  fs.writeFileSync(path.join(modules, 'example/package.json'), '{}')
  expect(installedDevkitDependenciesMatch(app)).toBe(true)
  fs.writeFileSync(path.join(modules, '.pnpm/lock.yaml'), 'older')
  expect(installedDevkitDependenciesMatch(app)).toBe(false)
})
it('preserves the old kit junction without mutating its archive content during branch switching', () => {
  const { root, app } = fixture()
  const kit = path.join(root, '.runtime/devkit-test')
  const modules = path.join(kit, 'app-modules')
  fs.mkdirSync(modules, { recursive: true }); fs.writeFileSync(path.join(modules, 'keep'), 'original')
  fs.symlinkSync(modules, path.join(app, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir')
  preserveDevkitModulesBeforeInstall(app, kit)
  expect(fs.existsSync(path.join(app, 'node_modules'))).toBe(false)
  expect(fs.readFileSync(path.join(modules, 'keep'), 'utf8')).toBe('original')
  expect(fs.readdirSync(path.join(root, '.runtime')).some(name => name.startsWith('preserved-app-modules-'))).toBe(true)
})
it('does not move a normal module directory or a junction to another workspace', () => {
  const { root, app } = fixture()
  const kit = path.join(root, 'kit'); fs.mkdirSync(kit)
  const modules = path.join(app, 'node_modules'); fs.mkdirSync(modules)
  preserveDevkitModulesBeforeInstall(app, kit)
  expect(fs.existsSync(modules)).toBe(true)
  fs.rmdirSync(modules)
  const unrelated = path.join(root, 'unrelated'); fs.mkdirSync(unrelated)
  fs.symlinkSync(unrelated, modules, process.platform === 'win32' ? 'junction' : 'dir')
  preserveDevkitModulesBeforeInstall(app, kit)
  expect(fs.lstatSync(modules).isSymbolicLink()).toBe(true)
})
it('resolves the new Electron binary after replacing a previously resolved module tree', () => {
  const { app } = fixture()
  const electron = path.join(app, 'node_modules/electron')
  fs.mkdirSync(electron, { recursive: true })
  fs.writeFileSync(path.join(electron, 'index.js'), 'module.exports="old-electron.exe"')
  expect(resolveElectronExecutable(app)).toBe('old-electron.exe')
  fs.writeFileSync(path.join(electron, 'index.js'), 'module.exports="new-electron.exe"')
  expect(resolveElectronExecutable(app)).toBe('new-electron.exe')
})
