import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AssetRef } from '../../../assets/assetTypes'
import type { GenerationCanvasNode } from '../../model/generationCanvasTypes'
const mocks = vi.hoisted(() => ({ add: vi.fn(() => 'copy'), nodes: [] as GenerationCanvasNode[] }))
vi.mock('../../../assets/addAssetToCurrentCanvas', () => ({ addAssetToCurrentCanvas: mocks.add }))
vi.mock('../../store/generationCanvasStore', () => ({ useGenerationCanvasStore: { getState: () => ({ nodes: mocks.nodes }) } }))
import { orbAssetLocalFile, prepareOrbImageEdit } from './orbAssetActions'
const asset: AssetRef = { id: 'c:n:r', name: '旧图', kind: 'image', source: 'canvas', origin: { source: 'canvas', nodeId: 'n', resultId: 'old' },
  renderUrl: 'oxlyc-local://asset/project/assets/old%20image.png', thumbUrl: 'oxlyc-local://asset/project/cache/thumb.png' }
beforeEach(() => { mocks.add.mockClear(); mocks.nodes = [] })
describe('orb asset actions', () => {
  it('reveals the exact original file rather than its thumbnail or latest node result', () => {
    expect(orbAssetLocalFile(asset)).toEqual({ projectId: 'project', relativePath: 'assets/old image.png' })
    expect(orbAssetLocalFile({ ...asset, renderUrl: 'https://example.com/remote.png' })).toBeNull()
    expect(orbAssetLocalFile({ ...asset, origin: { source: 'project', projectId: 'other', relativePath: 'assets/video.mp4' } }))
      .toEqual({ projectId: 'other', relativePath: 'assets/video.mp4' })
  })
  it('edits an idle current primary image in place without creating a duplicate', () => {
    mocks.nodes = [{ id: 'n', kind: 'image', title: 'node', position: { x: 0, y: 0 }, status: 'success', result: { id: 'old', type: 'image', url: asset.renderUrl } }]
    expect(prepareOrbImageEdit(asset)).toBe('n')
    expect(mocks.add).not.toHaveBeenCalled()
  })
  it('preserves the latest result when editing history and copies other-canvas images with colliding node ids', () => {
    const node: GenerationCanvasNode = { id: 'n', kind: 'image', title: 'node', position: { x: 0, y: 0 }, result: { id: 'new', type: 'image', url: 'new.png' } }
    mocks.nodes = [node]
    expect(prepareOrbImageEdit(asset)).toBe('copy')
    expect(mocks.add).toHaveBeenLastCalledWith(asset)
    expect(node.result?.url).toBe('new.png')
    node.result!.url = asset.renderUrl
    expect(prepareOrbImageEdit({ ...asset, otherCanvas: true })).toBe('copy')
    node.status = 'running'
    expect(prepareOrbImageEdit(asset)).toBe('copy')
    expect(prepareOrbImageEdit({ ...asset, kind: 'video' })).toBeNull()
  })
})
