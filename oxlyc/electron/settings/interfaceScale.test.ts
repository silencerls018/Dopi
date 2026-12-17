import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readInterfaceScale, resolveInterfaceScale, saveInterfaceScale } from './interfaceScale'

vi.mock('electron', () => ({ app: {} }))

describe('interface scale preference', () => {
  let root: string
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi-scale-'))
    vi.stubEnv('OXLYC_SETTINGS_DIR', root)
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    fs.rmSync(root, { recursive: true, force: true })
  })

  it('offers the choice on a fresh profile and remembers accepting the system default', () => {
    expect(readInterfaceScale()).toEqual({ value: 'system', showWelcome: true })
    saveInterfaceScale('system')
    expect(readInterfaceScale()).toEqual({ value: 'system', showWelcome: false })
  })

  it.each(['recent-workspaces.json', 'model-catalog.json', 'project-location.json', '.writing-skill-seed-v1'])(
    'keeps an existing profile with %s on the system default without a new prompt', file => {
      fs.writeFileSync(path.join(root, file), '{}')
      expect(readInterfaceScale()).toEqual({ value: 'system', showWelcome: false })
    },
  )

  it('rejects unsupported values and falls back safely when the preference cannot be parsed', () => {
    saveInterfaceScale(125)
    expect(() => saveInterfaceScale(0)).toThrow()
    expect(readInterfaceScale()).toEqual({ value: 125, showWelcome: false })
    for (const contents of ['{', '{"value":900}', 'null']) {
      fs.writeFileSync(path.join(root, 'interface-scale.json'), contents)
      expect(readInterfaceScale()).toEqual({ value: 'system', showWelcome: false })
    }
  })
})

describe('interface scale by display', () => {
  it('keeps 100% fixed on a 150% monitor and follows DPI only when requested', () => {
    for (const scale of [1, 1.25, 1.5, 2]) {
      const fixed = resolveInterfaceScale({ value: 100, showWelcome: false }, scale, [1600, 900], 'win32')
      expect(fixed.choices).toContain(100)
      expect(fixed.appliedPercent).toBe(100)
      const auto = resolveInterfaceScale({ value: 'system', showWelcome: false }, scale, [1600, 900], 'win32')
      expect(auto.appliedPercent).toBe(scale * 100)
    }
  })
  it('preserves the requested scale when the window is temporarily too small', () => {
    const pref = { value: 200, showWelcome: false }
    const small = resolveInterfaceScale(pref, 1.5, [1100, 720], 'win32')
    expect(small.appliedPercent).toBeLessThan(200)
    expect(small.choices).toContain(200)
    expect(resolveInterfaceScale(pref, 1.5, [2200, 930], 'win32').appliedPercent).toBe(200)
  })
  it('uses macOS points for both Retina and standard displays', () => {
    const pref = { value: 125, showWelcome: false }
    expect(resolveInterfaceScale(pref, 2, [1440, 900], 'darwin'))
      .toEqual(resolveInterfaceScale(pref, 1, [1440, 900], 'darwin'))
  })
})
