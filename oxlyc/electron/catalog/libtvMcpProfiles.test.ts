import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { parse } from 'yaml'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('electron', async () => ({ safeStorage: (await import('../testSupport/testSafeStorage')).testSafeStorage }))
import { withLibtvMcpRegistration, syncLibtvMcpProfiles, libtvMcpServerName } from './libtvMcpProfiles'
import { setLibtvMcpEnabled, saveLibtvMcpCredentials } from './libtvMcpStore'
import { ensureToken } from '../capabilityCore/security'
import { writeMcpPort } from '../capabilityCore/lockfile'
import { registerOxlycMcpInHermes } from '../capabilityCore/hermesMcpRegistration'

let directory: string
beforeEach(() => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-libtv-profiles-'))
  vi.stubEnv('OXLYC_SETTINGS_DIR', path.join(directory, 'settings'))
  vi.stubEnv('OXLYC_CAPABILITY_DIR', path.join(directory, 'capability'))
  vi.stubEnv('HERMES_HOME', path.join(directory, 'hermes'))
})
afterEach(() => { vi.unstubAllEnvs(); fs.rmSync(directory, { recursive: true, force: true }) })
const url = 'http://127.0.0.1:49152/libtv-mcp'
const original = '# keep my configuration\nmodel:\n  default: keep\nplatform_toolsets:\n  api_server: [wiki, oxlyc]\n  telegram: [no_mcp]\nmcp_servers:\n  oxlyc:\n    url: http://127.0.0.1:49152/mcp\n  libtv:\n    url: https://mcp.liblib.tv/mcp\n'

describe('LibTV Agent registration', () => {
  it('keeps the CLI/local entry and direct user MCP entry, then pauses only its own toolset', () => {
    const connected = withLibtvMcpRegistration(original, url, 'local-fixture', true)
    const data = parse(connected)
    expect(connected).toContain('# keep my configuration')
    expect(data.mcp_servers.libtv).toEqual(parse(original).mcp_servers.libtv)
    expect(data.mcp_servers.oxlyc).toEqual(parse(original).mcp_servers.oxlyc)
    expect(data.platform_toolsets.api_server).toEqual(['wiki', 'oxlyc', 'oxlyc_libtv'])
    expect(data.mcp_servers.oxlyc_libtv).toMatchObject({ url, headers: { Authorization: 'Bearer local-fixture' }, enabled: true, lazy: true, timeout: 1200 })
    expect(withLibtvMcpRegistration(connected, url, 'local-fixture', true)).toBe(connected)
    const paused = parse(withLibtvMcpRegistration(connected, url, 'local-fixture', false))
    expect(paused.mcp_servers.oxlyc_libtv.enabled).toBe(false)
    expect(paused.platform_toolsets).toEqual(parse(original).platform_toolsets)
    expect(paused.model).toEqual({ default: 'keep' })
  })
  it('leaves an unconnected profile byte-for-byte unchanged and rejects invalid config/endpoints', () => {
    expect(withLibtvMcpRegistration(original, url, 'local-fixture', false)).toBe(original)
    expect(() => withLibtvMcpRegistration('broken: [', url, 'local-fixture', true)).toThrow()
    expect(() => withLibtvMcpRegistration(original, 'https://evil.example/mcp', 'secret', true)).toThrow()
  })
  it('syncs existing managed profiles and future registrations, leaving unrelated profiles alone', async () => {
    ensureToken(); writeMcpPort(49152); setLibtvMcpEnabled(true)
    await saveLibtvMcpCredentials({ redirectUrl: 'http://127.0.0.1:1234/callback', tokens: { access_token: 'fixture', token_type: 'Bearer' } })
    const profile = path.join(directory, 'hermes', 'profiles', 'director', 'config.yaml')
    const bot = path.join(directory, 'hermes', 'profiles', 'private-bot', 'config.yaml')
    for (const file of [profile, bot]) fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(profile, original)
    fs.writeFileSync(bot, 'model:\n  default: independent\n')
    expect(syncLibtvMcpProfiles()).toBe(1)
    expect(syncLibtvMcpProfiles()).toBe(0)
    expect(parse(fs.readFileSync(profile, 'utf8')).mcp_servers[libtvMcpServerName('director')].enabled).toBe(true)
    expect(fs.readFileSync(bot, 'utf8')).toBe('model:\n  default: independent\n')
    const created = registerOxlycMcpInHermes({ profile: 'new-role', url: 'http://127.0.0.1:49152/mcp', token: 'local-fixture' })
    expect(created).not.toBeNull()
    expect(parse(fs.readFileSync(created!.configPath, 'utf8')).mcp_servers[libtvMcpServerName('new-role')].enabled).toBe(true)
    expect(libtvMcpServerName('director')).not.toBe(libtvMcpServerName('new-role'))
    setLibtvMcpEnabled(false)
    expect(syncLibtvMcpProfiles()).toBe(2)
    expect(parse(fs.readFileSync(profile, 'utf8')).mcp_servers[libtvMcpServerName('director')].enabled).toBe(false)
  })
  it('does not make an enabled but tokenless OAuth registration block native startup; reauthorization restores it', async () => {
    ensureToken(); writeMcpPort(49152); setLibtvMcpEnabled(true)
    const file = path.join(directory, 'hermes/profiles/director/config.yaml')
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, withLibtvMcpRegistration(original, url, 'local-fixture', true, 'director'))
    await saveLibtvMcpCredentials({ redirectUrl: 'http://127.0.0.1:1234/callback', client: { client_id: 'fixture' } })
    syncLibtvMcpProfiles()
    expect(parse(fs.readFileSync(file, 'utf8')).mcp_servers[libtvMcpServerName('director')].enabled).toBe(false)
    await saveLibtvMcpCredentials({ redirectUrl: 'http://127.0.0.1:1234/callback', tokens: { access_token: 'fixture', token_type: 'Bearer' } })
    syncLibtvMcpProfiles()
    const restored = parse(fs.readFileSync(file, 'utf8'))
    expect(restored.mcp_servers[libtvMcpServerName('director')]).toMatchObject({ enabled: true, lazy: true })
    expect(restored.mcp_servers.libtv).toEqual(parse(original).mcp_servers.libtv)
    expect(restored.model).toEqual(parse(original).model)
  })
})
