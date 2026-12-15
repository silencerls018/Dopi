import { EventEmitter } from 'node:events'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { latestAgyVersion, updateAgyCli } from './cliUpdate'

const mocks = vi.hoisted(() => ({ read: vi.fn(), spawn: vi.fn(), network: vi.fn(), exists: vi.fn() }))
vi.mock('node:child_process', () => ({ spawn: mocks.spawn }))
vi.mock('node:fs', () => ({ existsSync: mocks.exists }))
vi.mock('../nativeCliRelease', () => ({ readOfficialCliFile: mocks.read }))
vi.mock('../nativeAccountNetwork', () => ({ buildNativeAccountEnv: mocks.network }))

const exe = path.resolve('用户 文件夹', process.platform === 'win32' ? 'agy.exe' : 'agy')
beforeEach(() => {
  vi.resetAllMocks()
  mocks.network.mockImplementation((_provider, base) => ({ ...base, HTTPS_PROXY: 'http://proxy.invalid' }))
})
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks() })

describe('Antigravity CLI release check', () => {
  it.each([
    ['win32', 'x64', 'windows_amd64'], ['win32', 'arm64', 'windows_arm64'],
    ['darwin', 'x64', 'darwin_amd64'], ['darwin', 'arm64', 'darwin_arm64'],
    ['linux', 'x64', 'linux_amd64'], ['linux', 'arm64', 'linux_arm64'],
    ['linux', 'x64', 'linux_amd64_musl'], ['linux', 'arm64', 'linux_arm64_musl'],
  ] as const)('reads only the official %s %s release manifest for %s', (platform, arch, channel) => {
    vi.spyOn(os, 'platform').mockReturnValue(platform)
    vi.spyOn(os, 'arch').mockReturnValue(arch)
    mocks.exists.mockReturnValue(channel.endsWith('_musl'))
    mocks.read.mockResolvedValue(Buffer.from('{"version":"1.23.45","url":"https://ignored.invalid/installer"}'))
    return latestAgyVersion().then(version => {
      expect(version).toBe('1.23.45')
      expect(mocks.read).toHaveBeenCalledExactlyOnceWith('antigravity',
        'https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests/' + channel + '.json', 65536)
      expect(mocks.spawn).not.toHaveBeenCalled()
    })
  })
  it('does not substitute a release for an unsupported CPU', async () => {
    vi.spyOn(os, 'arch').mockReturnValue('ia32')
    await expect(latestAgyVersion()).rejects.toThrow('不支持')
    expect(mocks.read).not.toHaveBeenCalled()
  })
  it.each(['<private>', '{}', '{"version":"1.2.3-alpha"}', '{"version":10}'])('rejects invalid metadata', async body => {
    mocks.read.mockResolvedValue(Buffer.from(body))
    await expect(latestAgyVersion()).rejects.toThrow(/^.*Antigravity CLI 官方版本/)
    expect(mocks.spawn).not.toHaveBeenCalled()
  })
  it('keeps proxy and connection diagnostics private', async () => {
    mocks.read.mockRejectedValue(new Error('https://private.invalid'))
    await expect(latestAgyVersion()).rejects.toThrow(/^无法读取 Antigravity CLI 官方版本信息，请检查网络或代理设置。$/)
  })
})

describe('Antigravity CLI update', () => {
  it('runs only the selected updater, without shell, stdin or provider credentials', async () => {
    vi.stubEnv('NODE_OPTIONS', '--require=private')
    vi.stubEnv('ELECTRON_RUN_AS_NODE', '1')
    vi.stubEnv('GEMINI_API_KEY', 'private')
    const child = new EventEmitter()
    mocks.spawn.mockReturnValue(child)
    const done = updateAgyCli(exe)
    child.emit('close', 0, null)
    await expect(done).resolves.toBeUndefined()
    expect(mocks.network).toHaveBeenCalledWith('antigravity', expect.any(Object))
    expect(mocks.spawn).toHaveBeenCalledExactlyOnceWith(exe, ['update'], expect.objectContaining({
      cwd: path.dirname(exe), shell: false, windowsHide: true, stdio: 'ignore', timeout: 900000, killSignal: 'SIGKILL',
      env: expect.objectContaining({ HTTPS_PROXY: 'http://proxy.invalid' }),
    }))
    const env = mocks.spawn.mock.calls[0][2].env
    for (const key of ['NODE_OPTIONS', 'ELECTRON_RUN_AS_NODE', 'GEMINI_API_KEY']) expect(env[key]).toBeUndefined()
    expect(mocks.read).not.toHaveBeenCalled()
  })
  it.each(['agy', path.resolve('agy.cmd'), path.resolve('another.exe')])('rejects an invalid updater path %s', async bin => {
    await expect(updateAgyCli(bin)).rejects.toThrow('更新入口')
    expect(mocks.spawn).not.toHaveBeenCalled()
  })
  it.each(['error', 'exit', 'signal', 'throw'])('reports %s without private details or installer fallback', async kind => {
    const child = new EventEmitter()
    if (kind === 'throw') mocks.spawn.mockImplementation(() => { throw new Error('private path') })
    else mocks.spawn.mockReturnValue(child)
    const done = updateAgyCli(exe)
    if (kind === 'error') child.emit('error', new Error('private path'))
    if (kind === 'exit') child.emit('close', 1, null)
    if (kind === 'signal') child.emit('close', null, 'SIGKILL')
    await expect(done).rejects.toThrow(kind === 'signal' ? '超时' : '更新失败')
    expect(mocks.spawn).toHaveBeenCalledOnce()
  })
})
