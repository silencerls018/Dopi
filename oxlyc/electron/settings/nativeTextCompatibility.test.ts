import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { assertNativeTextCompatibility, readNativeTextCompatibility, writeNativeTextCompatibility } from './nativeTextCompatibility'

let root = ''
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-compatibility-')); vi.stubEnv('OXLYC_SETTINGS_DIR', root) })
afterEach(() => { vi.unstubAllEnvs(); fs.rmSync(root, { recursive: true, force: true }) })

describe('Hermes account compatibility preference', () => {
  it('is disabled by default and rejects malformed or truthy non-boolean values', () => {
    const file = path.join(root, 'hermes-account-compatibility.json')
    expect(readNativeTextCompatibility()).toEqual({ enabled: false })
    for (const input of ['not json', '{"enabled":"true"}', '{"enabled":1}', 'null']) {
      fs.writeFileSync(file, input)
      expect(readNativeTextCompatibility()).toEqual({ enabled: false })
    }
    expect(() => writeNativeTextCompatibility('true' as unknown as boolean)).toThrow('开关无效')
  })
  it('persists explicit opt-in and preserves all existing provider preferences when switched off', () => {
    const file = path.join(root, 'qoder-agent.json'), preserved = '{"enabled":true,"model":"kept","token":"fixture"}'
    fs.writeFileSync(file, preserved)
    writeNativeTextCompatibility(true)
    expect(readNativeTextCompatibility()).toEqual({ enabled: true })
    expect(() => assertNativeTextCompatibility()).not.toThrow()
    writeNativeTextCompatibility(false)
    expect(() => assertNativeTextCompatibility()).toThrow('兼容接入未开启')
    expect(fs.readFileSync(file, 'utf8')).toBe(preserved)
  })
})
