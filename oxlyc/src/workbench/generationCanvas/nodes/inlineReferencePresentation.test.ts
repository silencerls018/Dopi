import { expect, it } from 'vitest'
import { createGenerationNode } from '../model/graphOps'
import { inlineReferencePresentation } from './inlineReferencePresentation'

it('first and last image frames remain image thumbnails even though the first slot accepts videos', () => {
  const source = (id: string) => ({ ...createGenerationNode({ id, kind: 'image' }), result: { type: 'image' as const, url: `https://cdn.test/${id}.png`, createdAt: 1 } })
  const target = { ...createGenerationNode({ id: 'video', kind: 'video' }), meta: { archetype: { id: 'libtv-seedance-25', modeId: 'firstlast' } } }
  const result = inlineReferencePresentation(target, [source('first'), source('last'), target], [
    { id: '1', source: 'first', target: 'video', mode: 'first_frame' },
    { id: '2', source: 'last', target: 'video', mode: 'last_frame' },
  ])
  expect(result.map(fill => [fill.kind, fill.url])).toEqual([['image', 'https://cdn.test/first.png'], ['image', 'https://cdn.test/last.png']])
})
