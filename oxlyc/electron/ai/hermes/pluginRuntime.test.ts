import { afterEach, expect, it } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { preparePluginRuntime } from './pluginRuntime'

const root = mkdtempSync(path.join(tmpdir(), 'dopi-plugin-runtime-'))
const source = path.join(root, 'source')
const home = path.join(root, '测试 项目')
const file = path.join(home, 'enabled-features.json')
const env = { OXLYC_HERMES_PYTHON: path.join(root, 'python') }
function install(origin = 'oxlyc-release') {
  mkdirSync(path.join(source, 'pm'), { recursive: true })
  writeFileSync(path.join(source, 'pm', 'features.py'), '')
  writeFileSync(path.join(source, 'install-stamp.json'), JSON.stringify({ source: origin, updateMechanism: 'external' }))
}
afterEach(() => rmSync(root, { recursive: true, force: true }))

it('declares the editable runtime extras separately for each home without creating PM facts', () => {
  install()
  preparePluginRuntime(home, source, env)
  expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ schema: 1, extras: ['mcp', 'messaging'] })
  expect(existsSync(path.join(home, 'installs'))).toBe(false)
  const saved = '{"schema":1,"extras":["custom"]}'
  writeFileSync(file, saved)
  preparePluginRuntime(home, source, env)
  preparePluginRuntime(path.join(root, 'other'), source, env)
  expect(readFileSync(file, 'utf8')).toBe(saved)
  expect(existsSync(path.join(root, 'other', 'enabled-features.json'))).toBe(true)
})

it('leaves unknown checkouts, older releases, and external stores untouched', () => {
  preparePluginRuntime(home, source, env)
  install('other')
  preparePluginRuntime(home, source, env)
  install()
  preparePluginRuntime(home, source, {})
  preparePluginRuntime(home, source, { ...env, HERMES_RUNTIME_DIR: path.join(root, 'custom') })
  expect(existsSync(file)).toBe(false)
})
