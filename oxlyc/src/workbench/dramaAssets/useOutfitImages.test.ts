import { expect, it } from 'vitest'
import type { GenerationCanvasNode, GenerationNodeResult } from '../generationCanvas/model/generationCanvasTypes'
import { outfitNodeImages } from './useOutfitImages'

it('keeps full outfit reference images for generated nodes with provider-only results and history', () => {
  const result: GenerationNodeResult = { id: 'shirt', type: 'image', createdAt: 1,
    providerUrl: 'https://example.com/shirt.png', thumbnailUrl: 'https://example.com/shirt-thumb.png' }
  const node: GenerationCanvasNode = { id: 'costumes', kind: 'image', title: '球衣', position: { x: 0, y: 0 },
    result, history: [result, { ...result, id: 'older', providerUrl: 'https://example.com/older.png', thumbnailUrl: undefined },
      { ...result, id: 'local', url: 'oxlyc-local://asset/project/archived.png' },
      { id: 'video', type: 'video', createdAt: 1, url: 'https://example.com/video.mp4' }] }
  expect(outfitNodeImages(node).map(({ name, renderUrl, thumbUrl }) => [name, renderUrl, thumbUrl])).toEqual([
    ['球衣', result.providerUrl, result.thumbnailUrl],
    ['球衣', 'https://example.com/older.png', undefined],
    ['球衣', 'oxlyc-local://asset/project/archived.png', result.thumbnailUrl],
  ])
})
