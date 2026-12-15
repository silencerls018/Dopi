import fs from 'node:fs'
import { createHash } from 'node:crypto'
import { expect, it, vi } from 'vitest'
import { installZCodeDesktop, latestZCodeVersion } from './zcodeInstaller'

function fixture(arch = 'x64', version = '4.9.1') {
  const payload = Buffer.from('official installer fixture')
  const file = {
    url: 'https://cdn-zcode.z.ai/zcode/electron/releases/' + version + '/windows-' + arch + '/ZCode-' + version + '-win-' + arch + '.exe',
    size: payload.length,
    sha512: createHash('sha512').update(payload).digest('base64'),
  }
  const manifest = { version, files: [file] }
  const report = vi.fn()
  const deps = {
    platform: 'win32' as const, arch,
    present: vi.fn(async () => false),
    fetch: vi.fn(async (url: string, _options: RequestInit) => url === file.url
      ? new Response(payload) : new Response(JSON.stringify(manifest))),
    verify: vi.fn(async (target: string) => { expect(fs.readFileSync(target)).toEqual(payload) }),
    launch: vi.fn(async (_target: string, _args: string[]) => {}),
  }
  return { file, deps, report, payload, run: () => installZCodeDesktop(report, deps) }
}

it('checks a stable release without downloading or launching an installer', async () => {
  const { deps } = fixture('arm64', '4.9.1')
  expect(await latestZCodeVersion(deps)).toBe('4.9.1')
  expect(deps.fetch).toHaveBeenCalledTimes(1)
  expect(deps.launch).not.toHaveBeenCalled()
})

it.each([['x64', 'windows-x86_64', '4.9.1'], ['arm64', 'windows-aarch64', '5.0.21']])(
  'installs the current %s stable release only after validation and removes the installer', async (arch, apiPlatform, version) => {
    const { run, report, deps, file } = fixture(arch, version)
    await run()
    expect(deps.fetch).toHaveBeenCalledTimes(2)
    expect(deps.fetch.mock.calls[0][0]).toBe('https://zcode.z.ai/api/v1/releases/electron/manifest?platform=' + apiPlatform + '&channel=1')
    expect(deps.fetch.mock.calls[1][0]).toBe(file.url)
    for (const [, init] of deps.fetch.mock.calls) expect(init).toMatchObject({ credentials: 'omit', redirect: 'error' })
    expect(report.mock.calls.map(([progress]) => progress)).toEqual([
      { phase: 'downloading', bytes: 0, total: file.size },
      { phase: 'downloading', bytes: file.size, total: file.size },
      { phase: 'verifying' }, { phase: 'installing' },
    ])
    expect(deps.verify).toHaveBeenCalledBefore(deps.launch)
    const [target] = deps.verify.mock.calls[0]
    expect(deps.launch).toHaveBeenCalledWith(target, ['/S', '/currentuser'])
    expect(fs.existsSync(target)).toBe(false)
  })

it('does not download or replace an existing installation, including one installed during download', async () => {
  const { run, deps } = fixture()
  deps.present.mockResolvedValue(true)
  await run()
  expect(deps.fetch).not.toHaveBeenCalled()
  deps.present.mockResolvedValueOnce(false)
  await run()
  expect(deps.verify).toHaveBeenCalledOnce()
  expect(deps.launch).not.toHaveBeenCalled()
})

it.each(['host', 'version', 'size', 'hash', 'preview'])('rejects unsafe release metadata (%s) before download', async kind => {
  const { run, deps, file } = fixture('x64', kind === 'preview' ? '4.9.1-beta' : '4.9.1')
  if (kind === 'host') file.url = file.url.replace('cdn-zcode.z.ai', 'cdn-zcode.z.ai.example.org')
  if (kind === 'version') file.url = file.url.replaceAll('4.9.1', '4.9.0')
  if (kind === 'size') file.size = 2 ** 31
  if (kind === 'hash') file.sha512 = 'invalid'
  await expect(run()).rejects.toThrow('稳定版')
  expect(deps.fetch).toHaveBeenCalledOnce()
  expect(deps.launch).not.toHaveBeenCalled()
})

it.each(['truncated', 'oversize', 'corrupt'])('blocks %s payloads before signature check and execution', async kind => {
  const { run, deps, file } = fixture()
  if (kind === 'truncated') file.size++
  if (kind === 'oversize') file.size--
  if (kind === 'corrupt') file.sha512 = Buffer.alloc(64).toString('base64')
  await expect(run()).rejects.toThrow(/大小|SHA-512/)
  expect(deps.verify).not.toHaveBeenCalled()
  expect(deps.launch).not.toHaveBeenCalled()
})

it('does not execute an untrusted installer and retains the reason for retry', async () => {
  const { run, deps } = fixture()
  deps.verify.mockRejectedValueOnce(new Error('签名发布者不匹配'))
  await expect(run()).rejects.toThrow('签名发布者不匹配')
  expect(deps.launch).not.toHaveBeenCalled()
  expect(fs.existsSync(deps.verify.mock.calls[0][0])).toBe(false)
})

it('reports failed release lookup with the actual HTTP status and refreshes the manifest on retry', async () => {
  const { run, deps } = fixture()
  deps.fetch.mockResolvedValueOnce(new Response(null, { status: 503 }))
  await expect(run()).rejects.toThrow('HTTP 503')
  expect(deps.launch).not.toHaveBeenCalled()
  await run()
  expect(deps.fetch.mock.calls[1][0]).toBe(deps.fetch.mock.calls[0][0])
  expect(deps.launch).toHaveBeenCalledOnce()
})

it('does not contact the Windows update service on unsupported platforms', async () => {
  const { deps, report } = fixture()
  await expect(installZCodeDesktop(report, { ...deps, platform: 'darwin' })).rejects.toThrow('Windows')
  expect(deps.fetch).not.toHaveBeenCalled()
})
