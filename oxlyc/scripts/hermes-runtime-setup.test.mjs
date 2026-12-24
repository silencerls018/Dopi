import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
const { spawn } = vi.hoisted(() => ({ spawn: vi.fn() }))
vi.mock('node:child_process', () => ({ spawnSync: spawn }))
import { compareRuntimeVersions, prepareHermesRuntime, runtimeIsReady, selectedRuntime } from './hermes-runtime-setup.mjs'
import { OXLYC_APPROVED_HERMES } from '../electron/ai/hermes/runtimeUpdateChannels'

const roots = []
const sha = 'e'.repeat(40), oldSha = 'a'.repeat(40)
function write(root, name, value) {
  const file = path.join(root, name)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value))
}
function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-runtime-中文 '))
  roots.push(root)
  write(root, 'oxlyc/hermes-runtime.json', { version: '0.22.0', sha, pythonVersion: '3.14', venvDirectory: 'hermes-venv-py314' })
  write(root, 'oxlyc/hermes-desktop.json', { version: '0.22.0', sha })
  write(root, `.runtime/hermes-agent-sources/${sha}/pyproject.toml`, 'version = "0.0.0"')
  write(root, `.runtime/hermes-agent-sources/${sha}/scripts/write_install_stamp.py`, 'fixture writer')
  write(root, '.runtime/hermes-venv/.oxlyc-hermes-runtime-update.json', { sha: oldSha, version: '0.21.7' })
  write(root, '.runtime/hermes-venv/preserve.txt', 'working old environment')
  write(root, '.runtime/hermes-home/profiles/oxlyc/state.db', 'original chat data')
  const runtime = selectedRuntime(root)
  write(root, path.relative(root, runtime.python), 'fixture python')
  return { root, runtime }
}
function updatedFixture() {
  const { root } = fixture()
  const release = { version: '1.0.8', sha: 'b'.repeat(40) }
  write(root, '.runtime/hermes-deployment.json', {
    schema: 1, ...release, source: 'verified-in-app-update', venvDirectory: 'hermes-venv-py314',
  })
  const runtime = selectedRuntime(root)
  write(runtime.venvRoot, '.oxlyc-hermes-runtime-update.json', { ...release, source: 'editable-archive' })
  write(runtime.venvRoot, '.oxlyc-hermes-runtime-ready.json', { sha: release.sha, pythonVersion: '3.14' })
  write(runtime.sourceRoot, 'pyproject.toml', 'version = "1.0.6"')
  write(runtime.sourceRoot, 'scripts/write_install_stamp.py', 'fixture writer')
  return { root, runtime, release, stamp: path.join(runtime.sourceRoot, 'install-stamp.json') }
}
function fakePython(_command, args) {
  if (args.includes('--output')) {
    const get = key => args[args.indexOf(key) + 1]
    fs.writeFileSync(get('--output'), JSON.stringify({
      commit: get('--commit'), baseVersion: get('--base-version'), updateMechanism: get('--update-mechanism'),
    }))
  }
  return { status: 0, stdout: '', stderr: '' }
}
beforeEach(() => {
  vi.stubEnv('OXLYC_DEVKIT_ROOT', undefined)
  spawn.mockReset().mockImplementation(fakePython)
})
afterEach(() => {
  vi.unstubAllEnvs()
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true })
})

describe('Hermes 0.22 runtime rollout', () => {
  it('keeps the published release manifest and stable channel on the same official commit', () => {
    const manifest = JSON.parse(fs.readFileSync(new URL('../hermes-runtime.json', import.meta.url), 'utf8'))
    expect(manifest).toMatchObject(OXLYC_APPROVED_HERMES)
    const desktop = JSON.parse(fs.readFileSync(new URL('../hermes-desktop.json', import.meta.url), 'utf8'))
    expect(desktop).toMatchObject(OXLYC_APPROVED_HERMES)
    expect(manifest.pythonVersion).toBe('3.14')
  })
  it('upgrades an old installation instead of letting its marker override the project release', () => {
    const { runtime } = fixture()
    expect(runtime.target).toMatchObject({ version: '0.22.0', sha })
    expect(runtime.python).toContain('hermes-venv-py314')
    expect(runtimeIsReady(runtime)).toBe(false)
  })
  it('preserves a newer user update while moving it to the dedicated interpreter', () => {
    const { root } = fixture()
    write(root, '.runtime/hermes-venv/.oxlyc-hermes-runtime-update.json', { sha: oldSha, version: '0.23.1' })
    expect(selectedRuntime(root).target).toMatchObject({ version: '0.23.1', sha: oldSha })
  })
  it('rejects a manifest that would escape the runtime directory', () => {
    const { root } = fixture()
    write(root, 'oxlyc/hermes-runtime.json', { version: '0.22.0', sha, pythonVersion: '3.14', venvDirectory: '../../other' })
    expect(() => selectedRuntime(root)).toThrow('dedicated Python 3.14')
  })
  it('reuses the verified environment after an in-app upgrade instead of reinstalling into a new suffix', () => {
    const { root } = fixture()
    const release = { version: '0.22.2', sha: 'b'.repeat(40) }
    write(root, '.runtime/hermes-deployment.json', { schema: 1, ...release, venvDirectory: 'hermes-venv-py314' })
    write(root, '.runtime/hermes-venv-py314/.oxlyc-hermes-runtime-update.json', release)
    expect(selectedRuntime(root)).toMatchObject({ target: expect.objectContaining(release), venvRoot: path.join(root, '.runtime/hermes-venv-py314') })
    write(root, '.runtime/hermes-deployment.json', { schema: 1, ...release, venvDirectory: '../../outside' })
    expect(selectedRuntime(root).venvRoot).toBe(path.join(root, '.runtime/hermes-venv-py314-bbbbbbbbbbbb'))
  })
  it.each(['install', 'verify'])('does not publish a candidate or touch old data when %s fails', failure => {
    const { root, runtime } = fixture()
    const originalMarker = fs.readFileSync(path.join(root, '.runtime/hermes-venv/.oxlyc-hermes-runtime-update.json'), 'utf8')
    const readyFile = path.join(runtime.venvRoot, '.oxlyc-hermes-runtime-ready.json')
    fs.writeFileSync(readyFile, JSON.stringify({ sha: oldSha, pythonVersion: '3.14' }))
    spawn.mockImplementation((_command, args) => {
      const fail = args.some(arg => String(arg).endsWith(failure === 'install' ? 'install-hermes-runtime.py' : 'verify-hermes-runtime.py'))
      return fail ? { status: 1, stderr: 'candidate failed' } : fakePython(_command, args)
    })
    expect(() => prepareHermesRuntime(root, { launcher: { command: 'python', args: [] }, onProgress: () => {} })).toThrow('candidate failed')
    expect(fs.existsSync(runtime.markerPath)).toBe(false)
    expect(fs.existsSync(readyFile)).toBe(false)
    expect(fs.readFileSync(path.join(root, '.runtime/hermes-venv/.oxlyc-hermes-runtime-update.json'), 'utf8')).toBe(originalMarker)
    expect(fs.readFileSync(path.join(root, '.runtime/hermes-venv/preserve.txt'), 'utf8')).toBe('working old environment')
    expect(fs.readFileSync(path.join(root, '.runtime/hermes-home/profiles/oxlyc/state.db'), 'utf8')).toBe('original chat data')
  })
  it('publishes only after verification and skips installation on the next launch', () => {
    const { root, runtime } = fixture()
    prepareHermesRuntime(root, { launcher: { command: 'python', args: [] }, onProgress: () => {} })
    expect(JSON.parse(fs.readFileSync(runtime.markerPath, 'utf8'))).toMatchObject({ sha, version: '0.22.0' })
    expect(runtimeIsReady(runtime)).toBe(true)
    spawn.mockClear()
    prepareHermesRuntime(root, { launcher: { command: 'python', args: [] }, onProgress: () => {} })
    expect(spawn).toHaveBeenCalledTimes(3)
    expect(spawn.mock.calls.some(([, args]) => args.includes('--output'))).toBe(false)
    spawn.mockReturnValue({ status: 1 })
    expect(runtimeIsReady(runtime)).toBe(false)
  })
  it('compares numeric releases without lexical ordering or accepting an unknown version', () => {
    expect(compareRuntimeVersions('0.22.0', '0.9.0')).toBe(1)
    expect(compareRuntimeVersions('0.21.7', '0.22.0')).toBe(-1)
    expect(compareRuntimeVersions('unknown', '0.22.0')).toBeNull()
  })
  it('repairs an existing stamped install before readiness without reinstalling or changing profiles', () => {
    const { root, runtime } = fixture()
    write(root, path.relative(root, runtime.markerPath), { sha, version: '0.22.0' })
    write(root, path.relative(root, path.join(runtime.venvRoot, '.oxlyc-hermes-runtime-ready.json')), { sha, pythonVersion: '3.14' })
    write(runtime.sourceRoot, 'install-stamp.json', { commit: sha, baseVersion: '0.22.0', updateMechanism: 'external' })
    prepareHermesRuntime(root)
    expect(spawn.mock.calls[0][1]).toEqual(['-B', path.join(runtime.appRoot, 'scripts/hermes_runtime_compat.py'), runtime.sourceRoot])
    expect(spawn.mock.calls[1][1]).toContain('--check')
    expect(spawn.mock.calls).toHaveLength(3)
    expect(fs.readFileSync(path.join(root, '.runtime/hermes-home/profiles/oxlyc/state.db'), 'utf8')).toBe('original chat data')
  })
})

describe('managed release identity after an in-app update', () => {
  it('detects a missing stamp without writes, then repairs with the verified release and checks the loaded identity', () => {
    const { root, runtime, release, stamp } = updatedFixture()
    const before = fs.readFileSync(runtime.markerPath, 'utf8')
    expect(runtimeIsReady(runtime)).toBe(false)
    expect(fs.existsSync(stamp)).toBe(false)
    expect(spawn).not.toHaveBeenCalled()
    prepareHermesRuntime(root)
    expect(JSON.parse(fs.readFileSync(stamp, 'utf8'))).toEqual({
      commit: release.sha, baseVersion: release.version, updateMechanism: 'external',
    })
    expect(spawn.mock.calls[0][1].slice(0, 3)).toEqual(['-B', path.join(runtime.sourceRoot, 'scripts/write_install_stamp.py'), '--output'])
    expect(spawn.mock.calls[0][1][3]).not.toBe(stamp)
    expect(spawn.mock.calls[0][2].env.GIT_CEILING_DIRECTORIES).toBe(path.dirname(runtime.sourceRoot))
    expect(spawn.mock.calls.every(([command]) => command === runtime.python)).toBe(true)
    expect(spawn.mock.calls).toHaveLength(4)
    expect(spawn.mock.calls.at(-1)[1].slice(-3)).toEqual([expect.stringContaining('get_version_info()'), release.version, release.sha])
    expect(fs.readFileSync(runtime.markerPath, 'utf8')).toBe(before)
    expect(fs.readFileSync(path.join(root, '.runtime/hermes-home/profiles/oxlyc/state.db'), 'utf8')).toBe('original chat data')
    expect(runtimeIsReady(runtime)).toBe(true)
  })

  it.each(['commit', 'baseVersion', 'updateMechanism'])('never replaces a conflicting %s', key => {
    const { root, runtime, release, stamp } = updatedFixture()
    const original = JSON.stringify({ commit: release.sha, baseVersion: release.version, updateMechanism: 'external', [key]: 'other' })
    fs.writeFileSync(stamp, original)
    expect(runtimeIsReady(runtime)).toBe(false)
    expect(() => prepareHermesRuntime(root)).toThrow('版本标记')
    expect(fs.readFileSync(stamp, 'utf8')).toBe(original)
    expect(spawn).not.toHaveBeenCalled()
  })

  it('never tries to reinstall dependencies if Python resolves a conflicting release', () => {
    const { root, runtime, release, stamp } = updatedFixture()
    fs.writeFileSync(stamp, JSON.stringify({ commit: release.sha, baseVersion: release.version, updateMechanism: 'external' }))
    spawn.mockImplementation((_command, args) => ({ status: args.includes('-c') ? 78 : 0 }))
    expect(runtimeIsReady(runtime)).toBe(false)
    expect(() => prepareHermesRuntime(root)).toThrow('实际加载')
    expect(spawn.mock.calls.every(([command]) => command === runtime.python)).toBe(true)
    expect(fs.existsSync(path.join(runtime.venvRoot, '.oxlyc-hermes-runtime-ready.json'))).toBe(true)
  })

  it.each(['marker', 'deployment', 'source', 'ready', 'writer', 'checkout'])('refuses unverified or ambiguous sources (%s)', issue => {
    const { root, runtime, release, stamp } = updatedFixture()
    if (issue === 'marker') write(runtime.venvRoot, '.oxlyc-hermes-runtime-update.json', { ...release, source: 'git' })
    if (issue === 'deployment') fs.unlinkSync(path.join(runtime.runtimeRoot, 'hermes-deployment.json'))
    if (issue === 'source') write(runtime.runtimeRoot, 'hermes-deployment.json', { ...runtime.deployment, source: 'other' })
    if (issue === 'ready') write(runtime.venvRoot, '.oxlyc-hermes-runtime-ready.json', { sha, pythonVersion: '3.14' })
    if (issue === 'writer') fs.unlinkSync(path.join(runtime.sourceRoot, 'scripts/write_install_stamp.py'))
    if (issue === 'checkout') write(runtime.sourceRoot, '.git', 'gitdir: other')
    expect(() => prepareHermesRuntime(root)).toThrow(/发行/)
    expect(spawn).not.toHaveBeenCalled()
    expect(fs.existsSync(stamp)).toBe(false)
  })

  it.each(['cache', 'source', 'scripts'])('does not follow a redirected %s directory', entry => {
    const { root, runtime, stamp } = updatedFixture()
    const directory = { cache: path.dirname(runtime.sourceRoot), source: runtime.sourceRoot, scripts: path.join(runtime.sourceRoot, 'scripts') }[entry]
    const outside = path.join(root, 'outside')
    fs.renameSync(directory, outside)
    fs.symlinkSync(outside, directory, 'junction')
    expect(runtimeIsReady(runtime)).toBe(false)
    expect(() => prepareHermesRuntime(root)).toThrow('链接')
    expect(spawn).not.toHaveBeenCalled()
    expect(fs.existsSync(stamp)).toBe(false)
  })

  it.each([0, 1])('discards incomplete output from the writer (exit %i) without invalidating the environment', status => {
    const { root, runtime, stamp } = updatedFixture()
    const before = fs.readdirSync(runtime.sourceRoot)
    spawn.mockImplementationOnce((_command, args) => {
      fs.writeFileSync(args[args.indexOf('--output') + 1], '{')
      return { status, stderr: 'writer failed' }
    })
    expect(() => prepareHermesRuntime(root)).toThrow(/版本标记|writer failed/)
    expect(fs.existsSync(stamp)).toBe(false)
    expect(fs.readdirSync(runtime.sourceRoot)).toEqual(before)
    expect(fs.existsSync(path.join(runtime.venvRoot, '.oxlyc-hermes-runtime-ready.json'))).toBe(true)
    expect(spawn).toHaveBeenCalledTimes(1)
  })

  it('keeps the verified offline devkit read-only and does not require an archive stamp', () => {
    const { root, release } = updatedFixture()
    const kit = path.join(root, 'devkit')
    vi.stubEnv('OXLYC_DEVKIT_ROOT', kit)
    write(kit, 'manifest.json', { hermes: release })
    write(kit, 'python/python.exe', 'fixture python')
    write(kit, 'python/.oxlyc-hermes-runtime-update.json', release)
    write(kit, 'python/.oxlyc-hermes-runtime-ready.json', { sha: release.sha, pythonVersion: '3.14' })
    write(kit, 'hermes-agent/pyproject.toml', 'version = "1.0.6"')
    expect(prepareHermesRuntime(root).sourceRoot).toBe(path.join(kit, 'hermes-agent'))
    expect(spawn).toHaveBeenCalledTimes(2)
    expect(spawn.mock.calls[0][1]).toContain('--check')
    expect(fs.readdirSync(path.join(kit, 'hermes-agent'))).toEqual(['pyproject.toml'])
  })

  it('uses the real --check / bootstrap --hermes-only path offline without looking up system Python', async () => {
    const { root, runtime, stamp } = updatedFixture()
    const { spawnSync } = await vi.importActual('node:child_process')
    for (const file of ['bootstrap', 'bootstrapPython', 'pnpmRunner', 'hermes-deployment', 'hermes-runtime-setup', 'development-dependencies']) {
      write(root, `oxlyc/scripts/${file}.mjs`, fs.readFileSync(new URL(`./${file}.mjs`, import.meta.url), 'utf8'))
    }
    write(root, 'offline.cjs', `
      const fs = require('node:fs')
      require('node:child_process').spawnSync = (command, args) => {
        if (command !== process.env.TEST_PYTHON || args[0] !== '-B') throw Error('unexpected command ' + command)
        if (args.includes('--output')) {
          const get = key => args[args.indexOf(key) + 1]
          fs.writeFileSync(get('--output'), JSON.stringify({
            commit: get('--commit'), baseVersion: get('--base-version'), updateMechanism: get('--update-mechanism'),
          }))
        } else if (args[1] !== '-c' && !args[1].endsWith('hermes_runtime_compat.py')) throw Error('unexpected installation')
        return { status: 0 }
      }
      require('node:module').syncBuiltinESMExports()
      global.fetch = () => { throw Error('unexpected network') }
    `)
    const run = (name, arg) => spawnSync(process.execPath, ['--require', './offline.cjs', `oxlyc/scripts/${name}.mjs`, arg], {
      cwd: root, windowsHide: true, encoding: 'utf8', timeout: 10_000, input: 'n\n',
      env: { ...process.env, TEST_PYTHON: runtime.python, OXLYC_DEVKIT_ROOT: '' },
    })
    const check = () => run('hermes-runtime-setup', '--check')
    expect(check().status).toBe(1)
    expect(fs.existsSync(stamp)).toBe(false)
    const boot = run('bootstrap', '--hermes-only')
    expect(boot.status, boot.stderr + boot.stdout).toBe(0)
    expect(boot.stdout).not.toContain('允许联网')
    expect(JSON.parse(check().stdout)).toMatchObject({ ready: true, version: '1.0.8' })
  })
})
