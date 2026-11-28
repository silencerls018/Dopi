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
  write(root, `.runtime/hermes-agent-sources/${sha}/pyproject.toml`, 'version = "0.0.0"')
  write(root, '.runtime/hermes-venv/.oxlyc-hermes-runtime-update.json', { sha: oldSha, version: '0.21.7' })
  write(root, '.runtime/hermes-venv/preserve.txt', 'working old environment')
  write(root, '.runtime/hermes-home/profiles/oxlyc/state.db', 'original chat data')
  const runtime = selectedRuntime(root)
  write(root, path.relative(root, runtime.python), 'fixture python')
  return { root, runtime }
}
beforeEach(() => { spawn.mockReset(); spawn.mockReturnValue({ status: 0, stdout: '', stderr: '' }) })
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }) })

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
      return { status: fail ? 1 : 0, stdout: '', stderr: fail ? 'candidate failed' : '' }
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
    expect(spawn).toHaveBeenCalledTimes(2)
    expect(spawn.mock.calls[0][1]).not.toContain('install')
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
    write(root, path.relative(root, path.join(runtime.sourceRoot, 'install-stamp.json')), { commit: sha })
    prepareHermesRuntime(root)
    expect(spawn.mock.calls[0][1]).toEqual(['-B', path.join(runtime.appRoot, 'scripts/hermes_runtime_compat.py'), runtime.sourceRoot])
    expect(spawn.mock.calls[1][1]).toContain('--check')
    expect(spawn.mock.calls).toHaveLength(3)
    expect(fs.readFileSync(path.join(root, '.runtime/hermes-home/profiles/oxlyc/state.db'), 'utf8')).toBe('original chat data')
  })
})
