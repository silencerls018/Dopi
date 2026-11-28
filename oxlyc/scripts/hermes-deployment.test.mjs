import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { deploymentReleasePath, ensureDeploymentRelease, parseOfficialRelease, readDeploymentRelease } from './hermes-deployment.mjs'
import { selectedRuntime } from './hermes-runtime-setup.mjs'
import { selectedHermesDesktopSource } from './hermes-desktop-build.mjs'

const roots = []
const base = { version: '0.22.0', sha: 'a'.repeat(40) }
const latest = { version: '0.23.0', sha: 'b'.repeat(40) }
function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-deployment-中文 ')); roots.push(root)
  fs.mkdirSync(path.join(root, 'oxlyc'))
  fs.writeFileSync(path.join(root, 'oxlyc/hermes-runtime.json'), JSON.stringify({ ...base, pythonVersion: '3.14', venvDirectory: 'hermes-venv-py314' }))
  fs.writeFileSync(path.join(root, 'oxlyc/hermes-desktop.json'), JSON.stringify(base))
  return root
}
function official(target = latest) {
  return vi.fn(async url => ({ ok: true, json: async () => url.endsWith('/releases/latest')
    ? { tag_name: `v${target.version}`, name: `Hermes Agent v${target.version}`, target_commitish: 'main', prerelease: false, draft: false }
    : { sha: target.sha } }))
}
const quiet = () => {}
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }) })

describe('official stable release deployment', () => {
  it('pins a fresh install without querying latest and shares the approved release with the renderer', async () => {
    const root = fixture(), fetchImpl = vi.fn(() => { throw new Error('Unexpected network lookup') })
    const result = await ensureDeploymentRelease(root, { fetchImpl, onProgress: quiet })
    expect(result).toMatchObject({ ...base, channel: 'stable' })
    expect(fetchImpl).not.toHaveBeenCalled()
    expect(selectedRuntime(root).target).toMatchObject(base)
    expect(selectedHermesDesktopSource(path.join(root, 'oxlyc')).manifest).toEqual(base)
  })
  it('rejects mismatched Agent and Desktop pins before selecting a deployment', async () => {
    const root = fixture()
    fs.writeFileSync(path.join(root, 'oxlyc/hermes-desktop.json'), JSON.stringify(latest))
    await expect(ensureDeploymentRelease(root, { onProgress: quiet })).rejects.toThrow('same approved release')
    expect(readDeploymentRelease(root)).toBeNull()
  })
  it('corrects an older local selection to the approved pin without a latest lookup', async () => {
    const root = fixture(), file = deploymentReleasePath(root)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, JSON.stringify({ schema: 1, version: '0.21.0', sha: 'c'.repeat(40) }))
    const fetchImpl = vi.fn(() => { throw new Error('Unexpected network lookup') })
    expect(await ensureDeploymentRelease(root, { fetchImpl, onProgress: quiet })).toMatchObject(base)
    fs.writeFileSync(file, JSON.stringify({ schema: 1, ...base, sha: 'd'.repeat(40) }))
    expect(await ensureDeploymentRelease(root, { fetchImpl, onProgress: quiet })).toMatchObject(base)
    expect(fetchImpl).not.toHaveBeenCalled()
  })
  it('resolves the release tag and deploys the same new version to separate Agent and renderer caches', async () => {
    const root = fixture(), fetchImpl = official()
    await ensureDeploymentRelease(root, { refresh: true, fetchImpl, onProgress: quiet })
    expect(fetchImpl.mock.calls[1][0]).toBe('https://api.github.com/repos/NousResearch/hermes-agent/commits/v0.23.0')
    const agent = selectedRuntime(root), desktop = selectedHermesDesktopSource(path.join(root, 'oxlyc'))
    expect(agent.target).toMatchObject(latest)
    expect(desktop.manifest).toEqual(latest)
    expect(agent.sourceRoot).not.toBe(desktop.sourceRoot)
    expect(agent.venvRoot).toBe(path.join(root, '.runtime/hermes-venv-py314-bbbbbbbbbbbb'))
  })
  it('starts offline from the resolved selection without a lookup or a new build timestamp', async () => {
    const root = fixture()
    const selected = await ensureDeploymentRelease(root, { fetchImpl: official(), onProgress: quiet })
    const before = fs.statSync(deploymentReleasePath(root)).mtimeMs
    const fetchImpl = vi.fn(() => { throw new Error('offline') })
    expect(await ensureDeploymentRelease(root, { fetchImpl, onProgress: quiet })).toEqual(selected)
    expect(fetchImpl).not.toHaveBeenCalled()
    expect(fs.statSync(deploymentReleasePath(root)).mtimeMs).toBe(before)
  })
  it('refreshes on explicit update, retains the old environment, and never downgrades the selection', async () => {
    const root = fixture()
    await ensureDeploymentRelease(root, { fetchImpl: official(base), onProgress: quiet })
    const previous = selectedRuntime(root).venvRoot
    fs.mkdirSync(previous, { recursive: true }); fs.writeFileSync(path.join(previous, 'preserve'), 'old environment')
    await ensureDeploymentRelease(root, { refresh: true, fetchImpl: official(), onProgress: quiet })
    expect(selectedRuntime(root).target).toMatchObject(latest)
    const noLookup = vi.fn(() => { throw new Error('Unexpected network lookup') })
    expect(await ensureDeploymentRelease(root, { fetchImpl: noLookup, onProgress: quiet })).toMatchObject(latest)
    expect(noLookup).not.toHaveBeenCalled()
    expect(fs.readFileSync(path.join(previous, 'preserve'), 'utf8')).toBe('old environment')
    await ensureDeploymentRelease(root, { refresh: true, fetchImpl: official(base), onProgress: quiet })
    expect(readDeploymentRelease(root)).toMatchObject(latest)
  })
  it('keeps the previous selection when an explicit latest lookup fails', async () => {
    const root = fixture(), fetchImpl = vi.fn(async () => { throw new Error('offline') })
    await expect(ensureDeploymentRelease(root, { refresh: true, fetchImpl, onProgress: quiet })).rejects.toThrow('无法确认')
    expect(fs.existsSync(deploymentReleasePath(root))).toBe(false)
    await ensureDeploymentRelease(root, { fetchImpl: official(), onProgress: quiet })
    const before = fs.readFileSync(deploymentReleasePath(root), 'utf8')
    await expect(ensureDeploymentRelease(root, { refresh: true, fetchImpl, onProgress: quiet })).rejects.toThrow('无法确认')
    expect(fs.readFileSync(deploymentReleasePath(root), 'utf8')).toBe(before)
  })
  it('rejects prereleases, drafts, path-like tags and non-commit targets', () => {
    const release = { tag_name: 'v0.23.0', name: 'Hermes Agent v0.23.0' }
    for (const change of [{ prerelease: true }, { draft: true }, { tag_name: '../main' }]) {
      expect(() => parseOfficialRelease({ ...release, ...change }, { sha: latest.sha })).toThrow()
    }
    expect(() => parseOfficialRelease(release, { sha: 'main' })).toThrow()
    expect(parseOfficialRelease({ ...release, tag_name: 'v2026.10.15' }, { sha: latest.sha })).toMatchObject(latest)
  })
})
