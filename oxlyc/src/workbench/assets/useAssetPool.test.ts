import { describe, expect, it, vi } from 'vitest'
import type { AssetRef } from './assetTypes'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { composeAssetPoolSources, deriveStableCanvasAssets } from './useAssetPool'

function asset(overrides: Partial<AssetRef> & Pick<AssetRef, 'id' | 'renderUrl' | 'origin'>): AssetRef {
  return {
    kind: 'image',
    name: overrides.id,
    source: overrides.origin.source,
    ...overrides,
  }
}

describe('composeAssetPoolSources', () => {
  it('prefers the current categorized file when its storyboard copy is listed first', () => {
    const shot = asset({ id: 's', name: '巨型机甲', renderUrl: 'local://one.png', ownerCategoryId: 'shots',
      origin: { source: 'canvas', nodeId: 's' } })
    const home = { ...shot, id: 'h', ownerCategoryId: 'cast', origin: { source: 'canvas' as const, nodeId: 'h' } }
    expect(composeAssetPoolSources([shot, home], []).assets).toEqual([home])
    expect(composeAssetPoolSources([shot, { ...home, isHistoricalResult: true }], []).assets).toEqual([shot])
  })
  it('全部素材去重时保留画布来源，但项目素材仍保留独立的落盘文件来源', () => {
    const canvas = asset({
      id: 'node-1',
      renderUrl: 'oxlyc-local://asset/project-a/assets/generated/a.png',
      origin: { source: 'canvas', nodeId: 'node-1' },
    })
    const projectFile = asset({
      id: 'assets/generated/a.png',
      renderUrl: canvas.renderUrl,
      origin: { source: 'project', projectId: 'project-a', relativePath: 'assets/generated/a.png' },
    })

    const result = composeAssetPoolSources([canvas], [projectFile])

    expect(result.assets).toEqual([canvas])
    expect(result.canvasAssets).toEqual([canvas])
    expect(result.projectAssets).toEqual([projectFile])
  })

  it('节点仅改变位置或生成进度时保持素材 selector 引用稳定', () => {
    const base: GenerationCanvasNode = {
      id: 'node-1',
      kind: 'image',
      title: '画面',
      position: { x: 10, y: 20 },
      status: 'running',
      result: { id: 'result-1', type: 'image', url: 'asset://one.png' },
    }
    const first = deriveStableCanvasAssets([base], [])
    const progressOnly = deriveStableCanvasAssets([{
      ...base,
      position: { x: 600, y: 800 },
      progress: { phase: 'generating', percent: 75, message: '75%' },
    }], first)

    expect(progressOnly).toBe(first)

    const changedResult = deriveStableCanvasAssets([{
      ...base,
      result: { id: 'result-2', type: 'image', url: 'asset://two.png' },
    }], first)
    expect(changedResult).not.toBe(first)
    expect(changedResult[0]?.renderUrl).toBe('asset://two.png')
  })
})

describe('canvas asset cache invalidation', () => {
  const makeNode = (): GenerationCanvasNode => ({
    id: 'n', kind: 'asset', title: 'Original', position: { x: 0, y: 0 },
    result: { id: 'r', type: 'image', url: 'asset://first.png' },
  })

  it('does not re-read media for unchanged nodes or rebuild unchanged sibling assets', () => {
    const readResult = vi.fn(() => ({ id: 'r', type: 'image' as const, url: 'asset://first.png' }))
    const unchanged = { ...makeNode(), get result() { return readResult() } }
    const other = { ...makeNode(), id: 'other' }
    const nodes = [unchanged, other]
    const first = deriveStableCanvasAssets(nodes, [])
    readResult.mockClear()
    expect(deriveStableCanvasAssets(nodes, first)).toBe(first)
    const moved = deriveStableCanvasAssets([unchanged, { ...other, position: { x: 99, y: 10 } }], first)
    expect(moved).toBe(first)
    expect(readResult).not.toHaveBeenCalled()
  })

  it('refreshes names, classification, thumbnails and media types', () => {
    const node = makeNode()
    const first = deriveStableCanvasAssets([node], [])
    const changed = deriveStableCanvasAssets([{
      ...node, title: 'Renamed', meta: { visualTag: 'prop', audioTag: 'voice' },
      result: { id: 'r', type: 'video', url: 'asset://new.mp4', thumbnailUrl: 'asset://thumb.png' },
    }], first)
    expect(changed[0]).toMatchObject({
      name: 'Renamed', kind: 'video',
      renderUrl: 'asset://new.mp4', thumbUrl: 'asset://thumb.png',
      origin: { source: 'canvas', nodeId: 'n', resultId: 'r' },
    })
    expect(deriveStableCanvasAssets([{ ...node, meta: { visualTag: 'prop' } }], first)[0].semanticTag).toBe('prop')
    expect(deriveStableCanvasAssets([{
      ...node, meta: { audioTag: 'voice' }, result: { id: 'voice', type: 'audio', url: 'asset://voice.wav' },
    }], changed)[0].audioTag).toBe('voice')
  })

  it('handles history promotion/removal, undo, reorder and switching to a project with reused IDs', () => {
    const node = makeNode()
    const audio = { id: 'audio', type: 'audio' as const, url: 'asset://sound.wav' }
    const originalNodes = [{ ...node, history: [node.result!, audio] }]
    const first = deriveStableCanvasAssets(originalNodes, [])
    expect(first.map((asset) => asset.kind)).toEqual(['image', 'audio'])
    const promoted = deriveStableCanvasAssets([{ ...originalNodes[0], result: audio }], first)
    expect(promoted.map((asset) => asset.kind)).toEqual(['audio', 'image'])
    const removed = deriveStableCanvasAssets([{ ...node, result: audio, history: [audio] }], promoted)
    expect(removed.map((asset) => asset.kind)).toEqual(['audio'])
    expect(deriveStableCanvasAssets(originalNodes, removed)).toEqual(first)
    const other = { ...makeNode(), id: 'second' }
    const ordered = deriveStableCanvasAssets([node, other], [])
    expect(deriveStableCanvasAssets([other, node], ordered).map((asset) => asset.ownerNodeId)).toEqual(['second', 'n'])
    const switched = deriveStableCanvasAssets([{ ...makeNode(), result: { id: 'r', type: 'image', url: 'asset://project-b.png' } }], first)
    expect(switched[0].renderUrl).toBe('asset://project-b.png')
    expect(deriveStableCanvasAssets([], switched)).toEqual([])
  })
})
