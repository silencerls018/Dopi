import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mcpServerEntry } from '../../capabilityCore/mcpConfig'
import { openZCodeWorkspace, prepareZCodeWorkspace } from './zcodeWorkspace'

const mocks = vi.hoisted(() => ({ launch: vi.fn(), locate: vi.fn() }))
vi.mock('electron', () => ({ app: { getAppPath: () => '/dev/DOPI', isPackaged: false } }))
vi.mock('node:child_process', () => ({ spawn: mocks.launch }))
vi.mock('./zcodeInstallation', () => ({ discoverZCodeInstallation: mocks.locate }))

let root: string
const config = (directory: string) => path.join(directory, '.zcode', 'config.json')
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi-zcode-workspace-'))
  vi.stubEnv('OXLYC_SETTINGS_DIR', path.join(root, '测试 settings'))
  mocks.locate.mockResolvedValue({ desktopPath: path.join(root, 'ZCode.exe'), env: { ELECTRON_RUN_AS_NODE: '1' } })
})
afterEach(() => {
  vi.resetAllMocks()
  vi.unstubAllEnvs()
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 })
})

it('creates just the DOPI stdio entry, without any account settings or trust grants, once per workspace', async () => {
  const [first, second] = await Promise.all([prepareZCodeWorkspace(), prepareZCodeWorkspace()])
  expect(first).toBe(path.join(root, '测试 settings', 'DOPI 画布'))
  expect(first).toBe(second)
  const file = config(first)
  expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({ mcp: { servers: { dopi: mcpServerEntry() } } })
  const existing = JSON.stringify({ custom: 'preserve', mcp: { servers: { dopi: { ...mcpServerEntry(), timeoutMs: 12000 } } } })
  fs.writeFileSync(file, existing)
  expect(await prepareZCodeWorkspace()).toBe(first)
  expect(fs.readFileSync(file, 'utf8')).toBe(existing)
  expect(mocks.launch).not.toHaveBeenCalled()
})

it('does not repair over disabled, replaced, malformed or removed workspace settings', async () => {
  const file = config(await prepareZCodeWorkspace())
  for (const text of [
    JSON.stringify({ mcp: { servers: { dopi: { ...mcpServerEntry(), enabled: false } } } }),
    JSON.stringify({ mcp: { servers: { dopi: { ...mcpServerEntry(), command: 'other' } } } }),
    '{}', '{',
  ]) {
    fs.writeFileSync(file, text)
    await expect(prepareZCodeWorkspace()).rejects.toThrow(/停用|保留/)
    expect(fs.readFileSync(file, 'utf8')).toBe(text)
  }
  fs.unlinkSync(file)
  await expect(prepareZCodeWorkspace()).rejects.toThrow()
  expect(fs.existsSync(file)).toBe(false)
})

it('refuses workspace junctions and hard-linked configurations', async () => {
  const directory = await prepareZCodeWorkspace()
  const file = config(directory)
  fs.linkSync(file, path.join(root, 'extra.json'))
  await expect(prepareZCodeWorkspace()).rejects.toThrow('异常链接')
  const outside = path.join(root, 'outside')
  fs.mkdirSync(outside)
  fs.renameSync(path.dirname(file), path.join(root, 'original'))
  fs.symlinkSync(outside, path.dirname(file), 'junction')
  await expect(prepareZCodeWorkspace()).rejects.toThrow('异常链接')
  expect(fs.readdirSync(outside)).toEqual([])
})

it.runIf(process.platform === 'win32')('opens the desktop without a shell, avoiding CLI environment and credentials', async () => {
  vi.stubEnv('ANTHROPIC_API_KEY', 'private')
  vi.stubEnv('ZCODE_DATA_BASE_DIR', 'not-the-desktop')
  vi.stubEnv('ELECTRON_RUN_AS_NODE', '1')
  const child = Object.assign(new EventEmitter(), { unref: vi.fn() })
  mocks.launch.mockImplementation(() => { queueMicrotask(() => child.emit('spawn')); return child })
  expect(await openZCodeWorkspace()).toEqual({ ok: true })
  expect(mocks.launch).toHaveBeenCalledExactlyOnceWith(path.join(root, 'ZCode.exe'),
    ['--open-workspace', path.join(root, '测试 settings', 'DOPI 画布')],
    expect.objectContaining({ cwd: root, shell: false, detached: true, stdio: 'ignore', windowsHide: true }))
  const { env } = mocks.launch.mock.calls[0][2]
  for (const key of ['ZCODE_DATA_BASE_DIR', 'ANTHROPIC_API_KEY', 'ELECTRON_RUN_AS_NODE', 'OXLYC_SETTINGS_DIR']) {
    expect(env).not.toHaveProperty(key)
  }
  expect(child.unref).toHaveBeenCalledOnce()
})

it.runIf(process.platform === 'win32')('reports missing clients and failed launches without claiming a connection', async () => {
  mocks.locate.mockResolvedValueOnce(null)
  expect(await openZCodeWorkspace()).toMatchObject({ ok: false, error: expect.stringContaining('安装') })
  expect(mocks.launch).not.toHaveBeenCalled()
  const child = new EventEmitter()
  mocks.launch.mockImplementation(() => { queueMicrotask(() => child.emit('error', new Error('failed'))); return child })
  expect(await openZCodeWorkspace()).toMatchObject({ ok: false })
})
