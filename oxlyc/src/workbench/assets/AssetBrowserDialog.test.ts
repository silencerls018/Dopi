import { describe, expect, it } from 'vitest'
import { acceptedKindsForBrowserTab, assetBrowserChildTabs, assetBrowserRootTab, filterAndSortBrowserAssets } from './assetBrowserModel'
import type { AssetRef } from './assetTypes'

const asset = (overrides: Partial<AssetRef>): AssetRef => ({
  id: 'asset',
  kind: 'image',
  name: '素材',
  renderUrl: 'asset.png',
  source: 'canvas',
  origin: { source: 'canvas', nodeId: 'node' },
  ...overrides,
})

const assets = [
  asset({ id: 'old-character', name: '林夏', semanticTag: 'character', createdAt: '2026-08-01T00:00:00.000Z' }),
  asset({ id: 'new-scene', name: '出租屋', semanticTag: 'scene', createdAt: '2026-08-03T00:00:00.000Z' }),
  asset({ id: 'prop', name: '钥匙', semanticTag: 'prop', createdAt: '2026-08-02T00:00:00.000Z' }),
  asset({ id: 'video', kind: 'video', name: '成片', renderUrl: 'video.mp4', createdAt: '2026-08-04T00:00:00.000Z' }),
  asset({ id: 'audio', kind: 'audio', name: '环境声', renderUrl: 'audio.wav', createdAt: '2026-08-05T00:00:00.000Z' }),
  asset({ id: 'music', kind: 'audio', name: '配乐', audioTag: 'music', renderUrl: 'music.wav', createdAt: '2026-08-06T00:00:00.000Z' }),
  asset({ id: 'voice', kind: 'audio', name: '林夏音色', audioTag: 'voice', renderUrl: 'voice.wav', createdAt: '2026-08-07T00:00:00.000Z' }),
]

describe('full asset browser filtering', () => {
  it('models project assets and audio categories as child tabs', () => {
    expect(assetBrowserChildTabs('all')).toEqual(['project'])
    expect(assetBrowserRootTab('project')).toBe('all')
    expect(assetBrowserChildTabs('audio')).toEqual(['music', 'voice', 'sound', 'otherAudio'])
    expect(assetBrowserChildTabs('image')).toEqual(['character', 'scene', 'prop', 'otherImage'])
    expect(assetBrowserRootTab('prop')).toBe('image')
    expect(assetBrowserRootTab('voice')).toBe('audio')
    expect(acceptedKindsForBrowserTab('character')).toEqual(['image'])
    expect(acceptedKindsForBrowserTab('music')).toEqual(['audio'])
  })

  it('sorts all compatible assets newest first', () => {
    expect(filterAndSortBrowserAssets(assets, { tab: 'all', query: '' }).map((item) => item.id))
      .toEqual(['voice', 'music', 'audio', 'video', 'new-scene', 'prop', 'old-character'])
  })

  it('interleaves project files and canvas images by date before filtering, with undated images last', () => {
    const project = { source: 'project', projectId: 'p', relativePath: 'latest.png' } as const
    const images = [
      asset({ id: 'unknown', name: '图 A', updatedAt: 'invalid' }),
      asset({ id: 'canvas', name: '图 B', createdAt: '2026-08-02T00:00:00Z' }),
      asset({ id: 'file', name: '图 C', source: 'project', origin: project, updatedAt: '2026-08-03T00:00:00Z' }),
      asset({ id: 'older', name: '图 D', createdAt: '2026-08-01T00:00:00Z' }),
    ]
    const sorted = filterAndSortBrowserAssets(images, { tab: 'image', query: '' })
    expect(sorted.map(item => item.id)).toEqual(['file', 'canvas', 'older', 'unknown'])
    expect(images[0].id).toBe('unknown')
  })

  it('keeps unclassified media separate from explicit sound effects', () => {
    const sound = asset({ id: 'fx', kind: 'audio', audioTag: 'sound' })
    expect(filterAndSortBrowserAssets([...assets, sound], { tab: 'sound', query: '' }).map((item) => item.id)).toEqual(['fx'])
    expect(filterAndSortBrowserAssets([...assets, sound], { tab: 'otherAudio', query: '' }).map((item) => item.id)).toEqual(['audio'])
    expect(filterAndSortBrowserAssets([asset({ id: 'plain' }), ...assets], { tab: 'otherImage', query: '' }).map((item) => item.id)).toEqual(['plain'])
  })

  it('filters media kinds and semantic image tags independently', () => {
    expect(filterAndSortBrowserAssets(assets, { tab: 'video', query: '' }).map((item) => item.id)).toEqual(['video'])
    expect(filterAndSortBrowserAssets(assets, { tab: 'audio', query: '' }).map((item) => item.id)).toEqual(['voice', 'music', 'audio'])
    expect(filterAndSortBrowserAssets(assets, { tab: 'music', query: '' }).map((item) => item.id)).toEqual(['music'])
    expect(filterAndSortBrowserAssets(assets, { tab: 'voice', query: '' }).map((item) => item.id)).toEqual(['voice'])
    expect(filterAndSortBrowserAssets(assets, { tab: 'character', query: '' }).map((item) => item.id)).toEqual(['old-character'])
    expect(filterAndSortBrowserAssets(assets, { tab: 'scene', query: '' }).map((item) => item.id)).toEqual(['new-scene'])
    expect(filterAndSortBrowserAssets(assets, { tab: 'prop', query: '' }).map((item) => item.id)).toEqual(['prop'])
  })

  it('honors the destination slot kind and name search', () => {
    expect(filterAndSortBrowserAssets(assets, { tab: 'all', query: '屋', accept: ['image'] }).map((item) => item.id)).toEqual(['new-scene'])
    expect(filterAndSortBrowserAssets(assets, { tab: 'all', query: '', accept: ['audio'] }).map((item) => item.id)).toEqual(['voice', 'music', 'audio'])
  })

  it('can filter the separate current-project source without losing canvas-deduped files', () => {
    const projectOnly = [
      asset({ id: 'project-image', source: 'project', origin: { source: 'project', projectId: 'p', relativePath: 'a.png' } }),
      asset({ id: 'project-audio', kind: 'audio', source: 'project', origin: { source: 'project', projectId: 'p', relativePath: 'a.wav' } }),
    ]
    expect(filterAndSortBrowserAssets(projectOnly, { tab: 'project', query: '' }).map((item) => item.id))
      .toEqual(['project-image', 'project-audio'])
  })
})
