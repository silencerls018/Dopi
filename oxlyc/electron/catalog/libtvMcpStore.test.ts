import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('electron', async () => ({ safeStorage: (await import('../testSupport/testSafeStorage')).testSafeStorage }))
import { clearLibtvMcpCredentials, libtvMcpEnabled, readLibtvMcpCredentials, saveLibtvMcpCredentials, setLibtvMcpEnabled } from './libtvMcpStore'

let directory: string
beforeEach(() => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-libtv-store-'))
  vi.stubEnv('OXLYC_SETTINGS_DIR', directory)
})
afterEach(() => { vi.unstubAllEnvs(); fs.rmSync(directory, { recursive: true, force: true }) })

describe('independent LibTV MCP credentials', () => {
  it('pauses without losing authorization and disconnects without touching CLI credentials', async () => {
    const cliFile = path.join(directory, '.libtv', 'credentials.json')
    fs.mkdirSync(path.dirname(cliFile))
    fs.writeFileSync(cliFile, 'cli-fixture')
    expect(libtvMcpEnabled()).toBe(false)
    expect(readLibtvMcpCredentials()).toBeUndefined()
    const credentials = { redirectUrl: 'http://127.0.0.1:1234/callback', tokens: { access_token: 'fixture-token', token_type: 'Bearer' } }
    await saveLibtvMcpCredentials(credentials)
    setLibtvMcpEnabled(true)
    expect(libtvMcpEnabled()).toBe(true)
    expect(readLibtvMcpCredentials()).toEqual(credentials)
    setLibtvMcpEnabled(false)
    expect(readLibtvMcpCredentials()).toEqual(credentials)
    clearLibtvMcpCredentials()
    expect(libtvMcpEnabled()).toBe(false)
    expect(readLibtvMcpCredentials()).toBeUndefined()
    expect(fs.readFileSync(cliFile, 'utf8')).toBe('cli-fixture')
  })
  it('does not break local MCP registration when the optional store is malformed', () => {
    fs.writeFileSync(path.join(directory, 'libtv-mcp.json'), '{broken')
    expect(libtvMcpEnabled()).toBe(false)
    expect(readLibtvMcpCredentials()).toBeUndefined()
    clearLibtvMcpCredentials()
    expect(libtvMcpEnabled()).toBe(false)
  })
})
