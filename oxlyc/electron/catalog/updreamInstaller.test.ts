import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { hardenedFetch } from '../hardenedFetch'
import { runMediaProcess } from './mediaCliProcess'
import { installUpdream, UPDREAM_VERSION, updreamInstallation, updreamRoot } from './updreamInstaller'

vi.mock('electron', () => ({ app: { getPath: () => process.env.OXLYC_SETTINGS_DIR } }))
vi.mock('../hardenedFetch', () => ({ hardenedFetch: vi.fn() }))
vi.mock('./mediaCliProcess', () => ({ runMediaProcess: vi.fn() }))

const platform = process.platform
const supported = platform === 'win32' && process.arch === 'x64' ||
  platform === 'darwin' && ['arm64', 'x64'].includes(process.arch)
let root: string
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'updream-install-'))
  vi.stubEnv('OXLYC_SETTINGS_DIR', root)
  vi.clearAllMocks()
})
afterEach(() => {
  vi.unstubAllEnvs()
  fs.rmSync(root, { recursive: true, force: true })
})

describe('Updream installer', () => {
  it.runIf(supported)('coalesces requests and never launches a replacement that fails the published checksum', async () => {
    const folder = path.join(updreamRoot(), 'cli-' + UPDREAM_VERSION)
    fs.mkdirSync(folder, { recursive: true })
    const existing = path.join(folder, platform === 'win32' ? 'updream.exe' : 'updream')
    fs.writeFileSync(existing, 'tampered')
    expect(await updreamInstallation()).toMatchObject({ needsUpdate: true })
    vi.mocked(hardenedFetch).mockResolvedValue({
      status: 200, finalUrl: '', bytes: Buffer.from('invalid'), contentType: 'application/octet-stream', truncated: false,
    })
    const download = installUpdream()
    expect(installUpdream()).toBe(download)
    await expect(download).rejects.toThrow('校验失败')
    expect(hardenedFetch).toHaveBeenCalledTimes(1)
    expect(hardenedFetch).toHaveBeenCalledWith(expect.stringMatching(/^https:\/\/boss\.hdslb\.com\/updream\/cli\//),
      expect.objectContaining({ allowRedirect: false }))
    expect(runMediaProcess).not.toHaveBeenCalled()
    expect(fs.readFileSync(existing, 'utf8')).toBe('tampered')
    expect(fs.readdirSync(folder)).toEqual([path.basename(existing)])
  })
  it.runIf(!supported)('avoids downloading the wrong build on unsupported platforms', async () => {
    await expect(installUpdream()).rejects.toThrow('当前系统')
    expect(hardenedFetch).not.toHaveBeenCalled()
  })
})
