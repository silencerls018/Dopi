// 「视频第二天加载不出来」存量补救的判定、订阅与写回。
// 锁的行为：只救 http(s) 的图/视频结果；写回本地 url 时原链保进 providerUrl；
// 本地 url / 文本结果 / 空结果一律不动（幂等边界）。
import { describe, expect, it, vi } from 'vitest'
import * as assetApi from '../api/assetUploadApi'
import { useGenerationCanvasStore } from './store/generationCanvasStore'
import { initResultUrlRelocalizeBridge, relocalizedResultPatch, shouldRelocalizeResult } from './resultUrlRelocalizeBridge'
import type { GenerationNodeResult } from './model/generationCanvasTypes'

function result(partial: Partial<GenerationNodeResult>): GenerationNodeResult {
  return { id: 'r1', type: 'video', createdAt: 0, ...partial } as GenerationNodeResult
}

it('only sweeps on initial subscription and changed nodes, and ignores stale downloads and updates after unsubscribe', async () => {
  const store = useGenerationCanvasStore
  const initial = store.getState()
  const updateNode = vi.fn()
  const localUrl = 'oxlyc-local://asset/p/video.mp4'
  const upload = vi.spyOn(assetApi, 'importWorkbenchRemoteAssetUrl').mockResolvedValue({
    id: 'asset', data: { url: localUrl }, name: 'video.mp4', userId: '', createdAt: '', updatedAt: '',
  })
  const base = { id: 'clip', title: '视频', kind: 'video' as const, position: { x: 0, y: 0 } }
  const read = vi.fn(() => result({ url: 'https://example.org/old.mp4' }))
  store.setState({ nodes: [Object.freeze({ ...base, get result() { return read() } })], updateNode })
  const unsubscribe = initResultUrlRelocalizeBridge()
  try {
    expect(upload).toHaveBeenCalledOnce()
    read.mockClear()
    store.getState().setGenerationAiDraft('编辑中')
    store.getState().setGenerationAiMessages([])
    store.getState().setCanvasZoom(0.5)
    expect(read).not.toHaveBeenCalled()
    const replacement = result({ url: 'https://example.org/new.mp4' })
    store.setState({ nodes: [{ ...base, result: replacement }] })
    await Promise.resolve()
    expect(upload).toHaveBeenCalledTimes(2)
    expect(updateNode).toHaveBeenCalledExactlyOnceWith('clip', { result: expect.objectContaining({ url: localUrl, providerUrl: replacement.url }) })
    unsubscribe()
    store.setState({ nodes: [{ ...base, result: result({ url: 'https://example.org/other.mp4' }) }] })
    expect(upload).toHaveBeenCalledTimes(2)
  } finally {
    unsubscribe()
    store.setState(initial, true)
    upload.mockRestore()
  }
})

describe('shouldRelocalizeResult', () => {
  it('http(s) 的图/视频结果要救', () => {
    expect(shouldRelocalizeResult(result({ type: 'video', url: 'https://cdn.vendor.com/a.mp4' }))).toBe(true)
    expect(shouldRelocalizeResult(result({ type: 'image', url: 'http://cdn.vendor.com/a.png' }))).toBe(true)
  })

  it('已本地化(oxlyc-local)/文本/3D/空结果不动', () => {
    expect(shouldRelocalizeResult(result({ url: 'oxlyc-local://p1/assets/a.mp4' }))).toBe(false)
    expect(shouldRelocalizeResult(result({ type: 'text', url: 'https://x.com/a' }))).toBe(false)
    expect(shouldRelocalizeResult(result({ type: 'model3d', url: 'https://x.com/a.glb' }))).toBe(false)
    expect(shouldRelocalizeResult(result({ url: '' }))).toBe(false)
    expect(shouldRelocalizeResult(undefined)).toBe(false)
  })
})

describe('relocalizedResultPatch', () => {
  it('url 换成本地、原 CDN 链保进 providerUrl、图片同步 thumbnailUrl', () => {
    const source = result({ type: 'image', url: 'https://cdn.vendor.com/a.png', thumbnailUrl: 'https://cdn.vendor.com/a.png' })
    const patch = relocalizedResultPatch(source, 'oxlyc-local://p1/assets/a.png', 'asset-1')
    expect(patch?.url).toBe('oxlyc-local://p1/assets/a.png')
    expect(patch?.providerUrl).toBe('https://cdn.vendor.com/a.png')
    expect(patch?.thumbnailUrl).toBe('oxlyc-local://p1/assets/a.png')
    expect(patch?.assetId).toBe('asset-1')
  })

  it('已有 providerUrl 不覆盖；本地 url 为空/与原值相同 → null（不产生无谓写）', () => {
    const source = result({ url: 'https://cdn.vendor.com/a.mp4', providerUrl: 'https://origin.vendor.com/a.mp4' })
    expect(relocalizedResultPatch(source, 'oxlyc-local://p1/assets/a.mp4')?.providerUrl).toBe('https://origin.vendor.com/a.mp4')
    expect(relocalizedResultPatch(source, '')).toBeNull()
    expect(relocalizedResultPatch(source, 'https://cdn.vendor.com/a.mp4')).toBeNull()
  })

  it('补下载成功后清除下载失败标记', () => {
    const source = result({
      type: 'image',
      url: 'https://cdn.vendor.com/a.png',
      downloadStatus: 'failed',
      downloadError: 'fetch failed',
    })
    const patch = relocalizedResultPatch(source, 'oxlyc-local://p1/assets/a.png', 'asset-1')
    expect(patch?.downloadStatus).toBeUndefined()
    expect(patch?.downloadError).toBeUndefined()
  })
})
