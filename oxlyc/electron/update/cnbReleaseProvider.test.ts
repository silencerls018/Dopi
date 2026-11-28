import fs from 'node:fs'
import { GenericProvider } from 'electron-updater/out/providers/GenericProvider'
import type { AppUpdater } from 'electron-updater'
import type { ProviderRuntimeOptions } from 'electron-updater/out/providers/Provider'
import { describe, expect, it, vi } from 'vitest'

const packageJson = JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8'))
const publish = packageJson.build.publish as ConstructorParameters<typeof GenericProvider>[0]

describe('CNB feed with the installed electron-updater provider', () => {
  it.each([
    ['win32', 'latest.yml', 'oxlyc-win-x64.exe'],
    ['darwin', 'latest-mac.yml', 'oxlyc-mac-arm64.dmg'],
    ['darwin', 'latest-mac.yml', 'oxlyc-mac-x64.dmg'],
  ])('resolves %s update metadata and %s assets', async (platform, channelFile, artifact) => {
    const checksum = Buffer.alloc(64, 1).toString('base64')
    const request = vi.fn().mockResolvedValue([
      'version: 0.20.0', 'files:', `  - url: ${artifact}`, `    sha512: ${checksum}`, '    size: 1024',
    ].join('\n'))
    const provider = new GenericProvider(publish, {
      channel: null, isAddNoCacheQuery: false,
    } as unknown as AppUpdater, {
      platform, executor: { request }, isUseMultipleRangeRequest: publish.useMultipleRangeRequest,
    } as unknown as ProviderRuntimeOptions)

    const info = await provider.getLatestVersion()
    expect(info.version).toBe('0.20.0')
    expect(request).toHaveBeenCalledWith(expect.objectContaining({
      protocol: 'https:', hostname: 'cnb.cool', path: `/oclyc/newoxlyc/-/releases/download/latest/${channelFile}`,
    }), undefined)
    const [resolved] = provider.resolveFiles(info)
    expect(resolved.url.href).toBe(`https://cnb.cool/oclyc/newoxlyc/-/releases/download/latest/${artifact}`)
    expect(resolved.info.sha512).toBe(checksum)
    expect(provider.isUseMultipleRangeRequest).toBe(false)
  })
})
