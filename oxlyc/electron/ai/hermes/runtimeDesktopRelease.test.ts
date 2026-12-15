import { promises as fs } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { hermesDesktopUpdateState, prepareHermesDesktopPublication } from './runtimeDesktopRelease'

const roots: string[] = []
const old = { version: '0.22.1', sha: 'a'.repeat(40) }, next = { version: '0.22.2', sha: 'b'.repeat(40) }
async function write(file: string, contents: string) { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, contents) }
async function renderer(root: string, release: typeof old, chunk: string) {
  await write(path.join(root, 'index.html'), `<script src="./assets/${chunk}.js"></script>`)
  await write(path.join(root, `assets/${chunk}.js`), `export const version = '${release.version}'`)
  await write(path.join(root, 'oxlyc-build.json'), JSON.stringify(release))
  await write(path.join(root, 'oxlyc-boot-theme.js'), release.version)
}
async function fixture() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'oxlyc-desktop-更新 ')); roots.push(root)
  const appRoot = path.join(root, 'oxlyc'), output = path.join(appRoot, '.generated/hermes-desktop')
  const candidate = path.join(appRoot, '.generated/.hermes-update-test/hermes-desktop')
  const deployment = path.join(root, '.runtime/hermes-deployment.json')
  const python = path.join(root, '.runtime/hermes-venv-py314/Scripts/python.exe')
  const userData = path.join(root, '.runtime/hermes-home/profiles/director/state.db')
  await renderer(output, old, 'old'); await renderer(candidate, next, 'new')
  await write(deployment, JSON.stringify({ schema: 1, ...old }))
  await write(userData, 'existing conversations'); await write(python, 'existing Python')
  return { root, appRoot, output, candidate, deployment, python, userData }
}
afterEach(async () => { vi.restoreAllMocks(); for (const root of roots.splice(0)) await fs.rm(root, { recursive: true, force: true }) })

describe('Hermes UI publication and rollback', () => {
  it('requires the separate v1 Webapp and swaps its complete build on publish and rollback', async () => {
    const f = await fixture(), v1 = { version: '1.0.0', sha: 'c'.repeat(40) }
    await renderer(f.candidate, v1, 'new')
    await expect(prepareHermesDesktopPublication(f.candidate, v1, f.python, f.appRoot)).rejects.toThrow('官方 Webapp')
    for (const [desktop, chunk] of [[f.output, 'old'], [f.candidate, 'new']]) {
      const webapp = path.join(desktop, 'webapp')
      await write(path.join(webapp, 'index.html'), `<script src="./assets/${chunk}.js"></script>`)
      await write(path.join(webapp, 'hermes-build.json'), JSON.stringify({ schema: 1, product: 'webapp', outputHash: 'a'.repeat(64) }))
      await write(path.join(webapp, 'assets', chunk + '.js'), 'export {}')
    }
    const tx = await prepareHermesDesktopPublication(f.candidate, v1, f.python, f.appRoot)
    const assets = path.join(f.output, 'webapp', 'assets')
    await tx.commit()
    expect(await fs.readdir(assets)).toEqual(['new.js'])
    expect(await hermesDesktopUpdateState(v1, f.appRoot)).toMatchObject({ required: false })
    await tx.rollback()
    expect(await fs.readdir(assets)).toEqual(['old.js'])
    await tx.dispose()
  })
  it('prepares without modifying active files, publishes both selections, and retains open-page chunks', async () => {
    const f = await fixture(), before = await fs.readFile(f.deployment, 'utf8')
    const tx = await prepareHermesDesktopPublication(f.candidate, next, f.python, f.appRoot)
    expect(await fs.readFile(f.deployment, 'utf8')).toBe(before)
    expect(await fs.readFile(path.join(f.output, 'index.html'), 'utf8')).toContain('old.js')
    await tx.commit()
    expect(await hermesDesktopUpdateState(next, f.appRoot)).toEqual({ version: next.version, required: false })
    expect(JSON.parse(await fs.readFile(f.deployment, 'utf8'))).toMatchObject({ ...next, venvDirectory: 'hermes-venv-py314' })
    expect(await fs.readFile(path.join(f.output, 'assets/old.js'), 'utf8')).toContain(old.version)
    expect(await fs.readFile(path.join(f.output, 'assets/new.js'), 'utf8')).toContain(next.version)
    expect(await fs.readFile(f.userData, 'utf8')).toBe('existing conversations')
    await tx.dispose()
    expect(await fs.stat(path.dirname(f.candidate)).then(() => true, () => false)).toBe(false)
  })

  it('restores exact old entry, metadata, static assets and release selection after later failure', async () => {
    const f = await fixture(), before = await fs.readFile(f.deployment, 'utf8')
    const tx = await prepareHermesDesktopPublication(f.candidate, next, f.python, f.appRoot)
    await tx.commit(); await tx.rollback(); await tx.rollback()
    expect(await fs.readFile(f.deployment, 'utf8')).toBe(before)
    expect(await fs.readFile(path.join(f.output, 'index.html'), 'utf8')).toContain('old.js')
    expect(await fs.readFile(path.join(f.output, 'oxlyc-boot-theme.js'), 'utf8')).toBe(old.version)
    expect(await hermesDesktopUpdateState(old, f.appRoot)).toEqual({ version: old.version, required: false })
    expect(await fs.readFile(f.userData, 'utf8')).toBe('existing conversations')
    await tx.dispose()
  })

  it('recovers when the deployment record cannot be replaced after the UI entry changed', async () => {
    const f = await fixture(), rename = fs.rename.bind(fs)
    const tx = await prepareHermesDesktopPublication(f.candidate, next, f.python, f.appRoot)
    let failed = false
    vi.spyOn(fs, 'rename').mockImplementation(async (from, to) => {
      if (String(to) === f.deployment && !failed) { failed = true; throw new Error('selection locked') }
      return rename(from, to)
    })
    await expect(tx.commit()).rejects.toThrow('selection locked')
    await tx.rollback()
    expect(await hermesDesktopUpdateState(old, f.appRoot)).toMatchObject({ required: false })
    await tx.dispose()
  })

  it('detects same-version drift, incomplete output and stale startup selection', async () => {
    const f = await fixture()
    expect(await hermesDesktopUpdateState(next, f.appRoot)).toMatchObject({ required: true })
    await renderer(f.output, next, 'new')
    expect(await hermesDesktopUpdateState(next, f.appRoot)).toMatchObject({ required: true })
    await write(f.deployment, JSON.stringify({ schema: 1, ...next }))
    expect(await hermesDesktopUpdateState(next, f.appRoot)).toMatchObject({ required: false })
    await fs.rm(path.join(f.output, 'assets/new.js'))
    expect(await hermesDesktopUpdateState(next, f.appRoot)).toMatchObject({ required: true })
  })

  it('rejects the wrong release and paths outside the generated candidate directory before mutation', async () => {
    const f = await fixture()
    await expect(prepareHermesDesktopPublication(f.candidate, old, f.python, f.appRoot)).rejects.toThrow('版本不匹配')
    await expect(prepareHermesDesktopPublication(f.output, next, f.python, f.appRoot)).rejects.toThrow('candidate path')
    expect(await hermesDesktopUpdateState(old, f.appRoot)).toMatchObject({ required: false })
  })
})
