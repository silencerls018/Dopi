import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getDesktopBridge } from '../../../desktop/bridge'
import type { GenerationNodeResult } from '../model/generationCanvasTypes'
import { findCorrectMediaUrl, isRemoteHttpUrl, localizeRemoteResultUrl } from './resultAssetLocalization'

vi.mock('../../../desktop/bridge', () => ({ getDesktopBridge: vi.fn() }))
const mockedBridge = vi.mocked(getDesktopBridge)

function bridgeWithImport(importRemoteUrl: ReturnType<typeof vi.fn>) {
  return { assets: { importRemoteUrl } } as unknown as ReturnType<typeof getDesktopBridge>
}

function videoResult(url: string, overrides: Partial<GenerationNodeResult> = {}): GenerationNodeResult {
  return { id: 'r1', type: 'video', url, createdAt: 1, ...overrides }
}

describe('isRemoteHttpUrl', () => {
  it.each(['image', 'video'] as const)('does not infer corruption from an unknown %s extension', (type) => {
    for (const url of ['oxlyc-local://asset/p/original.bin', 'oxlyc-local://asset/p/original', 'https://cdn/media?id=2', 'data:image/png;base64,AA']) {
      expect(findCorrectMediaUrl({ id: 'r2', type, url, createdAt: 1,
        raw: { images: ['https://cdn/first.png', 'https://cdn/second.png'], video_url: 'https://cdn/first.mp4' },
      })).toBeNull()
    }
  })

  it('does not guess which video to recover from a batch', () => {
    expect(findCorrectMediaUrl(videoResult('oxlyc-local://asset/p/reference.png', {
      raw: { video_url: ['https://cdn/first.mp4', 'https://cdn/second.mp4'] },
    }))).toBeNull()
  })

  it('从误选参考 PNG 的视频结果原始响应中找回真正 MP4', () => {
    expect(findCorrectMediaUrl(videoResult('oxlyc-local://asset/p/1-1/files/reference.png', {
      raw: { video_url: ['https://cdn/reference.png', 'https://cdn/result.mp4'] },
    }))).toBe('https://cdn/result.mp4')
  })

  it('只认 http(s)——oxlyc-local / file / 空一律 false', () => {
    expect(isRemoteHttpUrl('https://cdn.vendor/x.mp4')).toBe(true)
    expect(isRemoteHttpUrl('http://cdn.vendor/x.mp4')).toBe(true)
    expect(isRemoteHttpUrl('oxlyc-local://asset/p/x.mp4')).toBe(false)
    expect(isRemoteHttpUrl('file:///x.mp4')).toBe(false)
    expect(isRemoteHttpUrl('')).toBe(false)
    expect(isRemoteHttpUrl(undefined)).toBe(false)
  })
})

describe('localizeRemoteResultUrl — 厂商临时 URL 落地结构闸', () => {
  beforeEach(() => {
    mockedBridge.mockReset()
  })

  it('oxlyc-local 结果 → 原样返回，绝不调 bridge（主进程已本地化时的零开销 no-op）', async () => {
    const importRemoteUrl = vi.fn()
    mockedBridge.mockReturnValue(bridgeWithImport(importRemoteUrl))
    const result = videoResult('oxlyc-local://asset/p/assets/generated/v.mp4')
    expect(await localizeRemoteResultUrl(result, 'proj-1', 'node-1')).toBe(result)
    expect(importRemoteUrl).not.toHaveBeenCalled()
  })

  it('http 结果 + projectId → 下载落地，换本地 url，原 CDN 进 providerUrl', async () => {
    const importRemoteUrl = vi.fn().mockResolvedValue({
      id: 'asset-9',
      data: { url: 'oxlyc-local://asset/proj-1/assets/generated/v.mp4' },
    })
    mockedBridge.mockReturnValue(bridgeWithImport(importRemoteUrl))
    const out = await localizeRemoteResultUrl(videoResult('https://cdn.vendor/v.mp4'), 'proj-1', 'node-1')
    expect(out.url).toBe('oxlyc-local://asset/proj-1/assets/generated/v.mp4')
    expect(out.providerUrl).toBe('https://cdn.vendor/v.mp4')
    expect(out.assetId).toBe('asset-9')
    expect(importRemoteUrl).toHaveBeenCalledWith({
      projectId: 'proj-1',
      url: 'https://cdn.vendor/v.mp4',
      kind: 'generated',
      ownerNodeId: 'node-1',
    })
  })

  it('已有 providerUrl → 不覆盖（保住原始来源）', async () => {
    const importRemoteUrl = vi.fn().mockResolvedValue({ data: { url: 'oxlyc-local://asset/p/v.mp4' } })
    mockedBridge.mockReturnValue(bridgeWithImport(importRemoteUrl))
    const out = await localizeRemoteResultUrl(
      videoResult('https://cdn.vendor/v.mp4', { providerUrl: 'https://origin/real.mp4' }),
      'proj-1',
      'node-1',
    )
    expect(out.providerUrl).toBe('https://origin/real.mp4')
  })

  it.each([false, true])('downloads every batch image even when primary is already local=%s', async (localPrimary) => {
    const importRemoteUrl = vi.fn(async ({ url }: { url: string }) => ({
      data: { url: url.replace('https://cdn.vendor/', 'oxlyc-local://asset/p/') },
    }))
    mockedBridge.mockReturnValue(bridgeWithImport(importRemoteUrl))
    const results = [0, 1, 2, 3].map((index): GenerationNodeResult => ({
      id: `image-${index}`, type: 'image', createdAt: 1,
      url: `${localPrimary && index === 0 ? 'oxlyc-local://asset/p/' : 'https://cdn.vendor/'}${index}.png`,
    }))
    const out = await localizeRemoteResultUrl({ ...results[0], batchResults: results.slice(1) }, 'p', 'node-1')
    expect([out, ...out.batchResults!].map((entry) => entry.url)).toEqual(
      [0, 1, 2, 3].map((index) => `oxlyc-local://asset/p/${index}.png`),
    )
    expect(importRemoteUrl).toHaveBeenCalledTimes(localPrimary ? 3 : 4)
  })

  it('keeps a failed batch download retryable and still saves the other images', async () => {
    const importRemoteUrl = vi.fn(async ({ url }: { url: string }) => {
      if (url.endsWith('1.png')) throw new Error('temporary download failure')
      return { data: { url: url.replace('https://cdn.vendor/', 'oxlyc-local://asset/p/') } }
    })
    mockedBridge.mockReturnValue(bridgeWithImport(importRemoteUrl))
    const results = [0, 1, 2].map((index): GenerationNodeResult => ({
      id: `image-${index}`, type: 'image', createdAt: 1, url: `https://cdn.vendor/${index}.png`,
    }))
    const out = await localizeRemoteResultUrl({ ...results[0], batchResults: results.slice(1) }, 'p', 'node-1')
    expect(out.url).toBe('oxlyc-local://asset/p/0.png')
    expect(out.batchResults?.[0]).toMatchObject({ url: 'https://cdn.vendor/1.png', downloadStatus: 'failed' })
    expect(out.batchResults?.[1].url).toBe('oxlyc-local://asset/p/2.png')
    expect(importRemoteUrl).toHaveBeenCalledTimes(3)
  })

  it('projectId 空（headless/首启窗口）→ 原样返回，不硬塞', async () => {
    const importRemoteUrl = vi.fn()
    mockedBridge.mockReturnValue(bridgeWithImport(importRemoteUrl))
    const result = videoResult('https://cdn.vendor/v.mp4')
    expect(await localizeRemoteResultUrl(result, '', 'node-1')).toBe(result)
    expect(importRemoteUrl).not.toHaveBeenCalled()
  })

  it('下载失败（URL 已过期/网络）→ 保留远端成品并标记只重试下载', async () => {
    const importRemoteUrl = vi.fn().mockRejectedValue(new Error('403 expired'))
    mockedBridge.mockReturnValue(bridgeWithImport(importRemoteUrl))
    const result = videoResult('https://cdn.vendor/expired.mp4')
    const out = await localizeRemoteResultUrl(result, 'proj-1', 'node-1')
    expect(out.url).toBe(result.url)
    expect(out.providerUrl).toBe(result.url)
    expect(out.downloadStatus).toBe('failed')
    expect(out.downloadError).toBe('403 expired')
  })

  it('无桌面环境（bridge/importRemoteUrl 缺）→ 原样返回', async () => {
    mockedBridge.mockReturnValue(undefined as unknown as ReturnType<typeof getDesktopBridge>)
    const result = videoResult('https://cdn.vendor/v.mp4')
    expect(await localizeRemoteResultUrl(result, 'proj-1', 'node-1')).toBe(result)
  })
})

describe('localizeRemoteResultUrl — 通道给的成品名（落盘文件名 = 节点的文件名）', () => {
  beforeEach(() => {
    mockedBridge.mockReset()
  })

  it('带了 assetName → 落盘用这个名字（6home：节点「22 社区调解室」→ 22 社区调解室.png）', async () => {
    const importRemoteUrl = vi.fn().mockResolvedValue({ data: { url: 'oxlyc-local://asset/p/22.png' } })
    mockedBridge.mockReturnValue(bridgeWithImport(importRemoteUrl))
    await localizeRemoteResultUrl(
      videoResult('https://cdn.vendor/v.mp4', { assetName: '22 社区调解室.png' }),
      'proj-1',
      'node-1',
      { sceneName: '1-1', nodeTitle: '发起任务的节点' },
    )
    expect(importRemoteUrl).toHaveBeenCalledWith(expect.objectContaining({
      sceneName: '1-1',
      nodeTitle: '发起任务的节点',
      preferredFileName: '22 社区调解室.png',
    }))
  })

  it('没带 assetName → 不传 fileName（沿用厂商 URL 自带的名字，其他通道行为一字不变）', async () => {
    const importRemoteUrl = vi.fn().mockResolvedValue({ data: { url: 'oxlyc-local://asset/p/v.mp4' } })
    mockedBridge.mockReturnValue(bridgeWithImport(importRemoteUrl))
    await localizeRemoteResultUrl(videoResult('https://cdn.vendor/v.mp4'), 'proj-1', 'node-1')
    expect(importRemoteUrl.mock.calls[0]?.[0]).not.toHaveProperty('fileName')
  })
})
