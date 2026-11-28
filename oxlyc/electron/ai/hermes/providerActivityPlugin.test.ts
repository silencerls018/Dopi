import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect, it, vi } from 'vitest'
import { parse } from 'yaml'
vi.mock('electron', () => ({ app: { getAppPath: () => process.cwd() } }))
import { ensureProviderActivityPlugin, PROVIDER_ACTIVITY_PLUGIN } from './providerActivityPlugin'

it('installs only activity transport in custom BOTs, with config backup and idempotent refresh', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-provider-plugin-'))
  const home = path.join(root, 'user-bot')
  try {
    ensureProviderActivityPlugin(home)
    expect(fs.existsSync(home)).toBe(false)
    fs.mkdirSync(home)
    const original = 'model: original\ntoolsets: [custom]\nplugins:\n  enabled: [existing]\n'
    fs.writeFileSync(path.join(home, 'config.yaml'), original)
    fs.writeFileSync(path.join(home, 'SOUL.md'), 'user persona')
    fs.writeFileSync(path.join(home, 'state.db'), 'user history')
    ensureProviderActivityPlugin(home)
    ensureProviderActivityPlugin(home)
    const config = parse(fs.readFileSync(path.join(home, 'config.yaml'), 'utf8'))
    expect(config).toMatchObject({ model: 'original', toolsets: ['custom'], plugins: { enabled: ['existing', PROVIDER_ACTIVITY_PLUGIN] } })
    const backups = fs.readdirSync(path.join(home, 'backups/provider-activity'))
    expect(backups).toHaveLength(1)
    expect(fs.readFileSync(path.join(home, 'backups/provider-activity', backups[0], 'config.yaml'), 'utf8')).toBe(original)
    expect(fs.readFileSync(path.join(home, 'SOUL.md'), 'utf8')).toBe('user persona')
    expect(fs.readFileSync(path.join(home, 'state.db'), 'utf8')).toBe('user history')
    expect(fs.readdirSync(path.join(home, 'plugins'))).toEqual([PROVIDER_ACTIVITY_PLUGIN])
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})
