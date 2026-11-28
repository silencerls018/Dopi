import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { hermesTestRuntime } from '../../../tests/helpers/hermesRuntime.mjs'

import { ensureProfilePluginEnabled } from './roleProfileConfig'
import { ensureRoleWikiPlugin, ensureProjectBoardPlugin, assertPluginPythonSourcesCompile, PROJECT_BOARD_PLUGIN_ID, ROLE_WIKI_PLUGIN_ID } from './roleWikiPlugin'

const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
const PLUGIN_SOURCE = path.join(APP_ROOT, 'resources', 'hermes-plugins', ROLE_WIKI_PLUGIN_ID)
const runtime = hermesTestRuntime()

let temporaryRoot: string
let profileHome: string

beforeEach(() => {
  vi.stubEnv('OXLYC_PYTHON', runtime.python)
  temporaryRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-role-wiki-plugin-'))
  profileHome = path.join(temporaryRoot, 'profiles', 'film-director')
})

afterEach(() => {
  vi.unstubAllEnvs()
  fs.rmSync(temporaryRoot, { recursive: true, force: true })
})

describe('Hermes role Wiki compatibility plugin', () => {
  it('retires an existing workflow plugin while preserving drafts and user files', () => {
    const source = path.join(APP_ROOT, 'resources', 'hermes-plugins', PROJECT_BOARD_PLUGIN_ID)
    const target = path.join(profileHome, 'plugins', PROJECT_BOARD_PLUGIN_ID)
    fs.mkdirSync(target, { recursive: true })
    fs.writeFileSync(path.join(target, '__init__.py'), 'old workflow')
    fs.writeFileSync(path.join(target, 'user-note.txt'), 'keep')
    ensureProjectBoardPlugin(profileHome, source)
    expect(fs.readFileSync(path.join(target, '__init__.py'))).toEqual(fs.readFileSync(path.join(source, '__init__.py')))
    expect(fs.readFileSync(path.join(target, 'user-note.txt'), 'utf8')).toBe('keep')
  })
  it('does not install workflow plugins in a new profile', () => {
    ensureProjectBoardPlugin(profileHome, path.join(APP_ROOT, 'resources', 'hermes-plugins', PROJECT_BOARD_PLUGIN_ID))
    expect(fs.existsSync(path.join(profileHome, 'plugins', PROJECT_BOARD_PLUGIN_ID))).toBe(false)
  })
  it('installs into the profile and refreshes only its managed files', () => {
    expect(ensureRoleWikiPlugin(profileHome, PLUGIN_SOURCE)).toBe(true)
    const target = path.join(profileHome, 'plugins', ROLE_WIKI_PLUGIN_ID)
    expect(fs.readFileSync(path.join(target, 'plugin.yaml'), 'utf8')).toContain('wiki_read_page')
    expect(fs.readFileSync(path.join(target, '__init__.py'), 'utf8')).toContain('def register(ctx)')

    fs.writeFileSync(path.join(target, 'user-note.txt'), 'keep', 'utf8')
    expect(ensureRoleWikiPlugin(profileHome, PLUGIN_SOURCE)).toBe(true)
    expect(fs.readFileSync(path.join(target, 'user-note.txt'), 'utf8')).toBe('keep')
  })

  it('enables the plugin idempotently while preserving other plugin settings', () => {
    const initial = 'plugins:\n  enabled:\n    - another-plugin\n  entries:\n    another-plugin:\n      settings:\n        mode: safe\n'
    const once = ensureProfilePluginEnabled(initial, ROLE_WIKI_PLUGIN_ID)
    const twice = ensureProfilePluginEnabled(once, ROLE_WIKI_PLUGIN_ID)

    expect(twice).toContain('- another-plugin')
    expect(twice).toContain('mode: safe')
    expect((twice.match(new RegExp(`- ${ROLE_WIKI_PLUGIN_ID}`, 'g')) || []).length).toBe(1)
  })

  it('py_compile preflight accepts the bundled plugin sources', () => {
    const source = path.join(APP_ROOT, 'resources', 'hermes-plugins', PROJECT_BOARD_PLUGIN_ID)
    expect(() => assertPluginPythonSourcesCompile(source)).not.toThrow()
  }, 30000)

  it('rejects invalid Python before it can be copied to a profile', () => {
    fs.mkdirSync(temporaryRoot, { recursive: true })
    fs.writeFileSync(path.join(temporaryRoot, '__init__.py'), 'def broken(:\n')
    expect(() => assertPluginPythonSourcesCompile(temporaryRoot)).toThrow('Python 语法预检失败')
    expect(fs.existsSync(profileHome)).toBe(false)
  })

})
