import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { initializeAppIdentity } from './appIdentity'

describe('display name compatibility', () => {
  const temporaryRoots: string[] = []
  afterEach(() => { for (const root of temporaryRoots.splice(0)) fs.rmSync(root, { recursive: true, force: true }) })
  const mockApp = (cliProfile = '') => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi-identity-'))
    temporaryRoots.push(root)
    return {
      root, commandLine: { getSwitchValue: vi.fn(() => cliProfile) },
      getName: vi.fn(() => 'oxlyc'), getPath: vi.fn(() => root), setPath: vi.fn((_name: string, value: string) => {
        if (!path.isAbsolute(value) || !fs.statSync(value).isDirectory()) throw new Error('Electron needs an existing absolute directory')
      }), setName: vi.fn(), setAboutPanelOptions: vi.fn(),
    }
  }
  it('keeps legacy profile and encryption identity while displaying the new product name', () => {
    const app = mockApp()
    initializeAppIdentity(app as unknown as Parameters<typeof initializeAppIdentity>[0], {})
    expect(app.setName).toHaveBeenCalledWith('oxlyc')
    expect(app.setAboutPanelOptions).toHaveBeenCalledWith({ applicationName: 'Dopi' })
    expect(app.setPath).toHaveBeenCalledWith('userData', path.join(app.root, 'oxlyc'))
    expect(app.setPath).toHaveBeenCalledWith('sessionData', path.join(app.root, 'oxlyc'))
  })
  it('preserves V8 account storage and encryption identity across startup', () => {
    const app = mockApp()
    app.getName.mockReturnValue('oxlyc-v8')
    initializeAppIdentity(app as unknown as Parameters<typeof initializeAppIdentity>[0], {})
    expect(app.setName).toHaveBeenCalledWith('oxlyc-v8')
    expect(app.setPath).toHaveBeenCalledWith('userData', path.join(app.root, 'oxlyc-v8'))
    expect(app.setPath).toHaveBeenCalledWith('sessionData', path.join(app.root, 'oxlyc-v8'))
    expect(app.setAboutPanelOptions).toHaveBeenCalledWith({ applicationName: 'Dopi V8' })
    expect(fs.existsSync(path.join(app.root, 'oxlyc'))).toBe(false)
  })
  it.each([true, false])('preserves explicit profile overrides on a fresh directory (env=%s)', useEnv => {
    const app = mockApp()
    const cliProfile = path.join(app.root, 'cli-profile')
    const envProfile = path.join(app.root, 'env-profile')
    app.commandLine.getSwitchValue.mockReturnValue(cliProfile)
    const expected = useEnv ? envProfile : cliProfile
    initializeAppIdentity(app as unknown as Parameters<typeof initializeAppIdentity>[0], { OXLYC_ELECTRON_USER_DATA_DIR: useEnv ? envProfile : '' })
    expect(app.setPath).toHaveBeenCalledWith('userData', expected)
    expect(app.setPath).toHaveBeenCalledWith('sessionData', expected)
  })
})
