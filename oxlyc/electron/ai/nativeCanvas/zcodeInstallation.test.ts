import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { discoverZCodeInstallation, resolveZCodeInstallation, resolveZCodeRuntime } from './zcodeInstallation'

let root: string
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'zcode-installation-')) })
afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

function writeFixture(directory: string) {
  const desktop = path.join(directory, 'ZCode.exe')
  const cli = path.join(directory, 'resources/glm/zcode.cjs')
  const config = path.join(directory, 'resources/config/provider/zcode-builtin.json')
  for (const file of [desktop, cli, config]) {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, 'fixture must never execute')
  }
  return { desktop, cli, config }
}

it('finds the standard Windows desktop installation and launches only its bundled CLI', () => {
  const files = writeFixture(path.join(root, 'Programs/ZCode'))
  const env = { LOCALAPPDATA: root, Path: 'example', NODE_OPTIONS: '--require=fake', ELECTRON_RUN_AS_NODE: '1',
    OPENAI_API_KEY: 'not-for-this-agent', ZCODE_API_KEY: 'unused', ZCODE_DATA_BASE_DIR: root, ZCODE_STORAGE_DIR: root }
  const entry = resolveZCodeInstallation({ env, platform: 'win32' })
  expect(entry).toMatchObject({ desktopPath: files.desktop, command: process.execPath,
    args: [files.cli, 'app-server', '--stdio'], env: { Path: 'example', ZCODE_BUILTIN_PROVIDER_CONFIG_FILE: files.config,
      ZCODE_DATA_BASE_DIR: root, ZCODE_STORAGE_DIR: root } })
  expect(entry?.env).not.toHaveProperty('NODE_OPTIONS')
  expect(entry?.env).not.toHaveProperty('ELECTRON_RUN_AS_NODE')
  expect(entry?.env).not.toHaveProperty('OPENAI_API_KEY')
  expect(entry?.env).not.toHaveProperty('ZCODE_API_KEY')
  expect(env.NODE_OPTIONS).toBe('--require=fake')
})

it('honors quoted custom locations and isolated configuration paths, and refuses a different executable', () => {
  const directory = path.join(root, '自定义 位置')
  const files = writeFixture(directory)
  const env = { OXLYC_ZCODE_DESKTOP_PATH: '"' + files.desktop + '"', ZCODE_BUILTIN_PROVIDER_CONFIG_FILE: 'sandbox/catalog',
    ZCODE_PERSONAL_PROVIDER_CONFIG_FILE: 'sandbox/personal' }
  expect(resolveZCodeInstallation({ env, platform: 'win32' })).toMatchObject({ desktopPath: files.desktop,
    env: { ZCODE_PERSONAL_PROVIDER_CONFIG_FILE: 'sandbox/personal', ZCODE_BUILTIN_PROVIDER_CONFIG_FILE: 'sandbox/catalog' } })
  env.OXLYC_ZCODE_DESKTOP_PATH = directory
  expect(resolveZCodeInstallation({ env, platform: 'win32' })?.desktopPath).toBe(files.desktop)
  env.OXLYC_ZCODE_DESKTOP_PATH = path.join(directory, 'Other.exe')
  expect(() => resolveZCodeInstallation({ env, platform: 'win32' })).toThrow(/OXLYC_ZCODE_DESKTOP_PATH/)
})

it('distinguishes an absent client from an installation without the protocol server', () => {
  const options = { env: { LOCALAPPDATA: root }, platform: 'win32' as const }
  expect(resolveZCodeInstallation(options)).toBeNull()
  const files = writeFixture(path.join(root, 'Programs/ZCode'))
  fs.unlinkSync(files.cli)
  expect(() => resolveZCodeInstallation(options)).toThrow(/更新或修复/)
})

it('finds an existing custom Windows installation before offering an installer', async () => {
  const home = path.join(root, 'home')
  const files = writeFixture(path.join(root, '应用 程序', 'ZCode'))
  const options = { home, env: {}, platform: 'win32' as const,
    windowsLocations: async () => ['relative', path.join(root, 'missing'), path.dirname(files.desktop)] }
  expect((await discoverZCodeInstallation(options))?.desktopPath).toBe(files.desktop)
  expect((await resolveZCodeRuntime(options))?.desktopPath).toBe(files.desktop)
})

it('prefers a complete running desktop over the standard installation and falls back if the client moves', async () => {
  const options = { home: root, env: { LOCALAPPDATA: root }, platform: 'win32' as const }
  const other = writeFixture(path.join(root, '工具 位置'))
  const standard = writeFixture(path.join(root, 'Programs/ZCode'))
  const windowsLocations = async () => [other.desktop]
  expect((await discoverZCodeInstallation({ ...options, windowsLocations }))?.desktopPath).toBe(other.desktop)
  fs.unlinkSync(other.cli)
  expect((await discoverZCodeInstallation({ ...options, windowsLocations }))?.desktopPath).toBe(standard.desktop)
  expect((await discoverZCodeInstallation({ ...options, windowsLocations: async () => { throw Error('offline') } }))?.desktopPath)
    .toBe(standard.desktop)
})

it('follows a relocated desktop data directory only when connecting and preserves isolated overrides', async () => {
  const options = { home: root, env: { LOCALAPPDATA: root }, platform: 'win32' as const }
  writeFixture(path.join(root, 'Programs/ZCode'))
  const file = path.join(root, '.zcode/v2/setting.json')
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const dataBaseDir = path.join(root, '迁移后的目录')
  fs.writeFileSync(file, JSON.stringify({ dataBaseDir, unrelated: 'never-forward' }))
  expect(resolveZCodeInstallation(options)?.env.ZCODE_DATA_BASE_DIR).toBeUndefined()
  const entry = await resolveZCodeRuntime(options)
  expect(entry?.env.ZCODE_DATA_BASE_DIR).toBe(dataBaseDir)
  expect(entry?.env).not.toHaveProperty('unrelated')
  const sandbox = { ...options, env: { ...options.env, ZCODE_DATA_BASE_DIR: root } }
  expect((await resolveZCodeRuntime(sandbox))?.env.ZCODE_DATA_BASE_DIR).toBe(root)
  fs.writeFileSync(file, JSON.stringify({ dataBaseDir: '../relative' }))
  expect((await resolveZCodeRuntime(options))?.env.ZCODE_DATA_BASE_DIR).toBeUndefined()
})
