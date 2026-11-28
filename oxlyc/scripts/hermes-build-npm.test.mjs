import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { compatibleBuildNode, ensureHermesBuildNpm, prepareHermesBuildPnpm, HERMES_BUILD_NPM_VERSION } from './hermes-build-npm.mjs'
const roots = []

it('selects a compatible installed tool without invoking relative PATH commands or a broken candidate', () => {
  const old = path.resolve('node-24/node.exe'), broken = path.resolve('broken/node.exe'), current = path.resolve('hermes-node-26/node.exe')
  const probe = vi.fn(file => ({ [old]: 'v24.18.0', [broken]: '', [current]: 'v26.12.1' })[file])
  const satisfies = vi.fn((version, range) => range === '>=26' && version === 'v26.12.1')
  expect(compatibleBuildNode('>=26', ['node', old, old, broken, current], satisfies, probe)).toBe(current)
  expect(probe.mock.calls.flat()).toEqual([old, broken, current])
})
it('reports the actual engine requirement when no installed tool can satisfy it', () => {
  expect(() => compatibleBuildNode('>=26', [path.resolve('node.exe')], () => false, () => 'v24.18.0')).toThrow('Node.js >=26')
})
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }) })
it('uses the local supported npm directly without relying on a system command shim', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hermes-npm-中文 ')); roots.push(root)
  const cli = path.join(root, 'hermes-build-tools/node_modules/npm/bin/npm-cli.js')
  fs.mkdirSync(path.dirname(cli), { recursive: true }); fs.writeFileSync(cli, '')
  const spawn = vi.fn(() => ({ status: 0, stdout: HERMES_BUILD_NPM_VERSION }))
  expect(ensureHermesBuildNpm(root, { node: '/node', spawn })).toEqual({ command: '/node', argsPrefix: [cli] })
  expect(spawn).toHaveBeenCalledTimes(1)
})
it('does not accept a broken or incompatible cached npm', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hermes-npm-')); roots.push(root)
  const cli = path.join(root, 'hermes-build-tools/node_modules/npm/bin/npm-cli.js')
  fs.mkdirSync(path.dirname(cli), { recursive: true }); fs.writeFileSync(cli, '')
  expect(() => ensureHermesBuildNpm(root, { node: '/missing/node', env: {}, spawn: () => ({ status: 1, stdout: HERMES_BUILD_NPM_VERSION }) })).toThrow('full Node.js')
})

function pnpmFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hermes-pnpm-中文 ')); roots.push(root)
  const source = path.join(root, 'source'), site = path.join(root, 'site-packages')
  for (const directory of [source, site, path.join(source, 'apps/desktop'), path.join(source, 'pm'), path.join(source, 'scripts/build')]) fs.mkdirSync(directory, { recursive: true })
  fs.writeFileSync(path.join(source, 'package.json'), JSON.stringify({ engines: { node: '>=26', pnpm: '^12' } }))
  fs.writeFileSync(path.join(source, 'apps/desktop/package.json'), JSON.stringify({ engines: { node: '>=26', npm: 'npm is refused' } }))
  fs.writeFileSync(path.join(source, 'pm/lock.json'), JSON.stringify({ packages: { pnpm: { version: '12.15.0' } } }))
  for (const file of ['pnpm-lock.yaml', 'pnpm-workspace.yaml', 'scripts/build/node-deps.mjs']) fs.writeFileSync(path.join(source, file), '')
  const python = path.join(root, 'python.exe'), node = path.join(root, 'node.exe'), pnpm = path.join(root, 'pnpm.exe')
  for (const file of [python, node, pnpm]) fs.writeFileSync(file, '')
  const spawn = vi.fn((command, args) => {
    if (command === python && args.includes('-c')) return { status: 0, stdout: site + '\n' }
    if (command === python && args.includes('prepare-pnpm')) {
      fs.writeFileSync(args.at(-1), JSON.stringify({ node, nodeVersion: '26.12.1', pnpm, version: '12.15.0' }))
      return { status: 0 }
    }
    return { status: 0, stdout: command === node ? 'v26.12.1\n' : '12.15.0\n' }
  })
  return { root, source, python, node, pnpm, spawn }
}

it('uses upstream PM locked binaries in a separate home and preserves dependency build-script policy', () => {
  const fixture = pnpmFixture()
  const originalPath = process.env.PATH
  const result = prepareHermesBuildPnpm(fixture.root, fixture.source, { python: fixture.python,
    env: { PATH: 'original-path', NPM_CONFIG_IGNORE_SCRIPTS: '1', npm_config_ignore_scripts: 'true' }, spawn: fixture.spawn })
  expect(result.node).toBe(fixture.node)
  expect(result.pnpm).toBe(fixture.pnpm)
  expect(result.env.HERMES_HOME).toBe(path.join(fixture.root, 'hermes-build-tools/pm/12.15.0'))
  expect(result.env.NPM_CONFIG_IGNORE_SCRIPTS).toBeUndefined()
  expect(result.env.npm_config_ignore_scripts).toBeUndefined()
  expect(result.env.PATH).toBe([path.dirname(fixture.node), path.dirname(fixture.pnpm), 'original-path'].join(path.delimiter))
  expect(process.env.PATH).toBe(originalPath)
  const prepare = fixture.spawn.mock.calls.find(([, args]) => args.includes('prepare-pnpm'))
  expect(prepare[1]).toContain(path.join(result.env.HERMES_HOME, 'tools'))
  expect(fixture.spawn.mock.calls.find(([command]) => command === fixture.pnpm)[2].cwd).toBe(fixture.source)
  expect(fixture.spawn.mock.calls.every(([, args]) => !args.includes('ci') && !args.includes('install'))).toBe(true)
})

it('rejects a pnpm executable that disagrees with the official lock instead of falling back to npm', () => {
  const fixture = pnpmFixture(), original = fixture.spawn
  const spawn = (command, args, options) => command === fixture.pnpm ? { status: 0, stdout: '12.14.0' } : original(command, args, options)
  expect(() => prepareHermesBuildPnpm(fixture.root, fixture.source, { python: fixture.python, spawn })).toThrow('locked receipt')
})
