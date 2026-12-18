import { expect, it, vi } from 'vitest'
import i18n from '../../../i18n'
import { getDesktopBridge } from '../../../desktop/bridge'
import { useProjectCanvasStore } from '../../project/projectCanvasStore'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { extractVideoFrameAssetToNode } from './extractVideoFrameToNode'

vi.mock('../../../desktop/bridge', () => ({ getDesktopBridge: vi.fn() }))

it('names the last frame after its source video, keeping it separate from blocking references', async () => {
  await i18n.changeLanguage('zh-CN')
  const extractFrame = vi.fn(async () => ({ url: 'oxlyc-local://asset/p/1-1/images/frame.png' }))
  vi.mocked(getDesktopBridge).mockReturnValue({ video: { extractFrame } } as unknown as ReturnType<typeof getDesktopBridge>)
  useProjectCanvasStore.setState({ projectId: 'p', activeCanvasId: 'a', canvases: [{ id: 'a', name: '1-1', createdAt: 0, updatedAt: 0, snapshot: { nodes: [], edges: [], groups: [] } }] })
  useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [] })
  const asset = { id: 'v', kind: 'video' as const, name: '镜头', renderUrl: 'oxlyc-local://asset/p/video.mp4', source: 'project' as const,
    origin: { source: 'project' as const, relativePath: 'video.mp4', projectId: 'p' } }
  expect((await extractVideoFrameAssetToNode(asset, 'last'))?.title).toBe('镜头·尾帧')
  expect(extractFrame).toHaveBeenCalledWith({ projectId: 'p', sceneName: '1-1', assetName: '镜头·尾帧', which: 'last', videoUrl: asset.renderUrl })
  expect((await extractVideoFrameAssetToNode(asset, 'first'))?.title).toBe('镜头·首帧')
  expect((await extractVideoFrameAssetToNode(asset, 2.4))?.title).toBe('镜头·当前帧')
})
