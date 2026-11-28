import { describe, expect, it } from 'vitest'
import type { AssetRef } from '../assets/assetTypes'
import { filterPromptCoverAssets } from './promptCoverAssets'

const asset = (id: string, kind: AssetRef['kind'], name: string): AssetRef => ({
  id, kind, name, renderUrl: `oxlyc-local://${id}`, source: 'project',
  origin: { source: 'project', projectId: 'p', relativePath: `${id}.png` },
})

describe('prompt cover assets', () => {
  it('filters video covers and excludes images/audio', () => {
    const assets = [asset('a', 'video', '雨夜'), asset('b', 'image', '雨夜'), asset('c', 'audio', '雨夜'), asset('d', 'video', '晴天')]
    expect(filterPromptCoverAssets(assets, '雨夜', 'video').map((item) => item.id)).toEqual(['a'])
    expect(filterPromptCoverAssets(assets, '', 'video').map((item) => item.id)).toEqual(['a', 'd'])
  })
  it('keeps the shared asset library order and excludes video/audio', () => {
    const newestFirst = [
      asset('new-image', 'image', '新图'),
      asset('video', 'video', '视频'),
      asset('old-image', 'image', '旧图'),
      asset('audio', 'audio', '声音'),
    ]
    expect(filterPromptCoverAssets(newestFirst, '').map((item) => item.id))
      .toEqual(['new-image', 'old-image'])
  })

  it('searches image names without reordering results', () => {
    const images = [asset('a', 'image', '雨夜窗前'), asset('b', 'image', '晴天窗前'), asset('c', 'image', '雨夜街道')]
    expect(filterPromptCoverAssets(images, '雨夜').map((item) => item.id)).toEqual(['a', 'c'])
  })
})
