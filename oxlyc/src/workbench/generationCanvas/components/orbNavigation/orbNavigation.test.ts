import { describe, expect, it } from 'vitest'
import { collectOrbAssets, filterOrbAssets, groupOrbAssets } from './orbGalleryModel'
import type { GenerationCanvasNode } from '../../model/generationCanvasTypes'

const node = (id: string, patch: Partial<GenerationCanvasNode> = {}): GenerationCanvasNode => ({
  id, kind: 'image', title: id, position: { x: 13, y: 29 },
  result: { id: `r-${id}`, type: 'image', url: `https://example.com/${id}`, createdAt: 100 }, ...patch,
})
describe('canvas orb navigation', () => {
  it('keeps all generated history, ignores imported reference images, and sorts newest first without mutating nodes', () => {
    const imported = node('import', { meta: { source: 'asset-upload' } })
    const generated = node('gen', { result: { id: 'new', type: 'video', url: 'new.mp4', createdAt: 400 },
      history: [{ id: 'old', type: 'audio', url: 'old.mp3', createdAt: 200 }] })
    const input = [imported, generated], before = JSON.stringify(input)
    const assets = collectOrbAssets(input, [], 'current', 'generated')
    expect(assets.map((a) => a.renderUrl)).toEqual(['new.mp4', 'old.mp3'])
    expect(JSON.stringify(input)).toBe(before)
    expect(groupOrbAssets(assets, 'generated').map((g) => g.assets.length)).toEqual([0, 1, 1])
  })
  it('recognizes new generations on an originally imported node', () => {
    const imported = node('mixed', { meta: { source: 'asset-upload' }, result: { id: 'gen', type: 'image', url: 'gen.png', createdAt: 300, taskId: 'task' },
      history: [{ id: 'upload', type: 'image', url: 'upload.png', createdAt: 100 }] })
    expect(collectOrbAssets([imported], [], 'c', 'generated').map((a) => a.renderUrl)).toEqual(['gen.png'])
  })
  it('keeps unclassified assets alongside semantic groups', () => {
    const assets = collectOrbAssets([node('normal'), node('cast', { meta: { visualTag: 'character' } }), node('prop', { meta: { visualTag: 'prop' } })], [], 'c', 'assets')
    expect(assets).toHaveLength(3)
    expect(groupOrbAssets(assets, 'assets').map((g) => g.assets.length)).toEqual([1, 0, 1, 1])
  })
  it('filters all three media kinds without dropping unclassified imports or changing the input', () => {
    const input = ['image', 'video', 'audio'].map((type) => node(type, {
      kind: 'asset', meta: { source: 'upload' }, result: { id: type, type: type as 'image' | 'video' | 'audio', url: type, createdAt: 100 },
    }))
    const assets = collectOrbAssets(input, [], 'c', 'assets')
    expect(assets).toHaveLength(3)
    for (const kind of ['image', 'video', 'audio'] as const) expect(filterOrbAssets(assets, kind).map((asset) => asset.kind)).toEqual([kind])
    expect(filterOrbAssets(assets, 'all')).toBe(assets)
    expect(groupOrbAssets(assets, 'assets').filter((group) => group.assets.length)).toEqual([{ key: 'unclassified', label: '', assets }])
    expect(collectOrbAssets(input, [], 'c', 'generated')).toEqual([])
  })
  it('uses live active nodes, includes other canvases, and does not cap results at 24', () => {
    const assets = collectOrbAssets(Array.from({ length: 35 }, (_, i) => node(`live-${i}`)), [
      { id: 'active', name: '当前', createdAt: 1, updatedAt: 1, snapshot: { nodes: [node('stale')], edges: [], groups: [] } },
      { id: 'other', name: '其他', createdAt: 1, updatedAt: 1, snapshot: { nodes: [node('other')], edges: [], groups: [] } },
    ], 'active', 'generated')
    expect(assets).toHaveLength(36)
    expect(assets.some((asset) => asset.name === 'stale')).toBe(false)
    expect(assets.find((asset) => asset.name === 'other')?.otherCanvas).toBe(true)
  })
})
