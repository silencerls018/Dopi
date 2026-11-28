import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getDesktopBridge } from '../../../desktop/bridge'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { runProjectAssetHealthCheck } from './projectAssetHealthCheck'
import { useProjectCanvasStore } from '../../project/projectCanvasStore'
import type { GenerationNodeResult } from '../model/generationCanvasTypes'

vi.mock('../../../desktop/bridge', () => ({ getDesktopBridge: vi.fn() }))
const mockedBridge = vi.mocked(getDesktopBridge)

function bridgeWithImport(importRemoteUrl: ReturnType<typeof vi.fn>) {
  return { assets: { importRemoteUrl } } as unknown as ReturnType<typeof getDesktopBridge>
}

function seedVideoNode(url: string): string {
  const node = useGenerationCanvasStore.getState().addNode({ kind: 'video', title: '镜头', prompt: 's' })
  useGenerationCanvasStore.getState().updateNode(node.id, {
    status: 'success',
    result: { id: `${node.id}-r`, type: 'video', url, createdAt: 1 },
  })
  return node.id
}

function urlOf(nodeId: string): string | undefined {
  return useGenerationCanvasStore.getState().nodes.find((node) => node.id === nodeId)?.result?.url
}

describe('runProjectAssetHealthCheck — 开项目抢救漏落的厂商临时 URL', () => {
  beforeEach(() => {
    useProjectCanvasStore.setState({ projectId: 'proj-1', activeCanvasId: 'scene-1', canvases: [] })
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], selectedNodeIds: [], groups: [] })
    mockedBridge.mockReset()
  })

  it('http 节点 → 下载落地并写回本地 url；oxlyc-local 节点原样不动、不调 bridge', async () => {
    const importRemoteUrl = vi.fn().mockResolvedValue({
      id: 'a1',
      data: { url: 'oxlyc-local://asset/proj-1/assets/generated/v.mp4' },
    })
    mockedBridge.mockReturnValue(bridgeWithImport(importRemoteUrl))
    const staleNode = seedVideoNode('https://cdn.vendor/v.mp4')
    const healthyNode = seedVideoNode('oxlyc-local://asset/proj-1/assets/generated/ok.mp4')

    await runProjectAssetHealthCheck('proj-1')

    expect(urlOf(staleNode)).toBe('oxlyc-local://asset/proj-1/assets/generated/v.mp4')
    expect(urlOf(healthyNode)).toBe('oxlyc-local://asset/proj-1/assets/generated/ok.mp4')
    // 只为 http 那一个节点下载，健康的不碰
    expect(importRemoteUrl).toHaveBeenCalledTimes(1)
    expect(importRemoteUrl).toHaveBeenCalledWith(expect.objectContaining({ url: 'https://cdn.vendor/v.mp4' }))
  })

  it('存量视频误落参考 PNG → 从 raw 找回 MP4、下载并改回视频文件', async () => {
    const importRemoteUrl = vi.fn().mockResolvedValue({
      id: 'v1',
      data: { url: 'oxlyc-local://asset/proj-1/1-1/videos/result.mp4' },
    })
    mockedBridge.mockReturnValue(bridgeWithImport(importRemoteUrl))
    const nodeId = seedVideoNode('oxlyc-local://asset/proj-1/1-1/files/reference.png')
    const node = useGenerationCanvasStore.getState().nodes.find((candidate) => candidate.id === nodeId)!
    useGenerationCanvasStore.getState().updateNode(nodeId, {
      result: {
        ...node.result!,
        raw: { video_url: ['https://cdn/reference.png', 'https://cdn/result.mp4'] },
      },
    })

    await runProjectAssetHealthCheck('proj-1')

    expect(importRemoteUrl).toHaveBeenCalledWith(expect.objectContaining({ url: 'https://cdn/result.mp4' }))
    expect(urlOf(nodeId)).toBe('oxlyc-local://asset/proj-1/1-1/videos/result.mp4')
  })

  it.each([false, true])('preserves four distinct .bin images and repairs only a collapsed batch=%s', async (corrupted) => {
    const remote = [0, 1, 2, 3].map((i) => `https://cdn/image-${i}.png`)
    const local = [0, 1, 2, 3].map((i) => `oxlyc-local://asset/proj-1/image-${i}.bin`)
    const importRemoteUrl = vi.fn(async ({ url }: { url: string }) => ({
      id: `asset-${remote.indexOf(url)}`, data: { url: local[remote.indexOf(url)] },
    }))
    mockedBridge.mockReturnValue(bridgeWithImport(importRemoteUrl))
    const ids = local.map((url, i) => {
      const node = useGenerationCanvasStore.getState().addNode({ kind: 'image', title: `image ${i}` })
      const result: GenerationNodeResult = {
        id: `source-task-batch-${i}`, taskId: 'task-batch', type: 'image', createdAt: 1,
        url: corrupted ? local[0] : url, providerUrl: remote[corrupted ? 0 : i],
        assetId: `asset-${corrupted ? 0 : i}`, thumbnailUrl: remote[i],
        raw: { data: { id: 'task-batch', status: 'completed', result: { images: [{ url: remote }] } } },
      }
      useGenerationCanvasStore.getState().updateNode(node.id, { result, history: [result] })
      return node.id
    })
    const before = useGenerationCanvasStore.getState().nodes.map(({ id, position, title }) => ({ id, position, title }))
    await runProjectAssetHealthCheck('proj-1')
    expect(ids.map(urlOf)).toEqual(local)
    expect(useGenerationCanvasStore.getState().nodes.map(({ id, position, title }) => ({ id, position, title }))).toEqual(before)
    for (const [i, node] of useGenerationCanvasStore.getState().nodes.entries()) {
      expect(node.result).toMatchObject({ url: local[i], providerUrl: remote[i], assetId: `asset-${i}` })
      expect(node.history?.[0]).toEqual(node.result)
    }
    expect(importRemoteUrl).toHaveBeenCalledTimes(corrupted ? 3 : 0)
    await runProjectAssetHealthCheck('proj-1')
    expect(ids.map(urlOf)).toEqual(local)
    expect(importRemoteUrl).toHaveBeenCalledTimes(corrupted ? 3 : 0)
  })

  it('救不回（URL 已过期，下载失败）→ 保持原 http，交给播放守卫诚实报错', async () => {
    const importRemoteUrl = vi.fn().mockRejectedValue(new Error('403'))
    mockedBridge.mockReturnValue(bridgeWithImport(importRemoteUrl))
    const node = seedVideoNode('https://cdn.vendor/expired.mp4')

    await runProjectAssetHealthCheck('proj-1')

    expect(urlOf(node)).toBe('https://cdn.vendor/expired.mp4')
  })

  it('projectId 空 → 直接返回，不扫不调 bridge', async () => {
    const importRemoteUrl = vi.fn()
    mockedBridge.mockReturnValue(bridgeWithImport(importRemoteUrl))
    seedVideoNode('https://cdn.vendor/v.mp4')

    await runProjectAssetHealthCheck('')

    expect(importRemoteUrl).not.toHaveBeenCalled()
  })

  it('体检期间节点被换掉（用户重生成）→ 不用旧结果覆盖新的', async () => {
    let resolveImport: (value: unknown) => void = () => {}
    const importRemoteUrl = vi.fn().mockImplementation(
      () => new Promise((resolve) => { resolveImport = resolve }),
    )
    mockedBridge.mockReturnValue(bridgeWithImport(importRemoteUrl))
    const node = seedVideoNode('https://cdn.vendor/v.mp4')

    const check = runProjectAssetHealthCheck('proj-1')
    // 下载在途时，用户重生成把该节点换成了新的本地结果
    useGenerationCanvasStore.getState().updateNode(node, {
      result: { id: 'fresh', type: 'video', url: 'oxlyc-local://asset/proj-1/assets/generated/fresh.mp4', createdAt: 2 },
    })
    resolveImport({ data: { url: 'oxlyc-local://asset/proj-1/assets/generated/stale.mp4' } })
    await check

    // 新结果不被过期体检的旧本地化覆盖
    expect(urlOf(node)).toBe('oxlyc-local://asset/proj-1/assets/generated/fresh.mp4')
  })

  it('recovers the three hidden remote candidates without duplicating the local primary', async () => {
    const importRemoteUrl = vi.fn(async ({ url }: { url: string }) => ({
      data: { url: url.replace('https://cdn/', 'oxlyc-local://asset/proj-1/') },
    }))
    mockedBridge.mockReturnValue(bridgeWithImport(importRemoteUrl))
    const node = useGenerationCanvasStore.getState().addNode({ kind: 'image', categoryId: 'scene' })
    const history = [0, 1, 2, 3].map((index): GenerationNodeResult => ({
      id: `r-${index}`, type: 'image', createdAt: 1,
      url: `${index === 0 ? 'oxlyc-local://asset/proj-1/' : 'https://cdn/'}${index}.png`,
    }))
    useGenerationCanvasStore.getState().updateNode(node.id, { result: history[0], history })
    await runProjectAssetHealthCheck('proj-1')
    const live = useGenerationCanvasStore.getState().nodes.find((entry) => entry.id === node.id)!
    const nodes = useGenerationCanvasStore.getState().nodes
    expect(nodes.map((entry) => entry.result?.url)).toEqual([0, 1, 2, 3].map((i) => `oxlyc-local://asset/proj-1/${i}.png`))
    expect(live.history).toHaveLength(1)
    expect(live.result?.url).toBe(history[0].url)
    expect(importRemoteUrl).toHaveBeenCalledTimes(3)
    await runProjectAssetHealthCheck('proj-1')
    expect(useGenerationCanvasStore.getState().nodes).toHaveLength(4)
    expect(importRemoteUrl).toHaveBeenCalledTimes(3)
  })

  it.each(['project', 'canvas'])('does not write an old download into a different %s', async (change) => {
    let finish: (value: unknown) => void = () => {}
    const importRemoteUrl = vi.fn(() => new Promise((resolve) => { finish = resolve }))
    mockedBridge.mockReturnValue(bridgeWithImport(importRemoteUrl))
    const node = seedVideoNode('https://cdn.vendor/v.mp4')
    const check = runProjectAssetHealthCheck('proj-1')
    useProjectCanvasStore.setState(change === 'project' ? { projectId: 'proj-2' } : { activeCanvasId: 'scene-2' })
    finish({ data: { url: 'oxlyc-local://asset/proj-1/stale.mp4' } })
    await check
    expect(urlOf(node)).toBe('https://cdn.vendor/v.mp4')
  })
})
