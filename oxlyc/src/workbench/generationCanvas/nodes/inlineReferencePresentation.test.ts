import { expect, it } from 'vitest'
import { createGenerationNode } from '../model/graphOps'
import { inlineReferencePresentation } from './inlineReferencePresentation'
import { encodeMention } from '../../assets/promptMentions'

it('keeps the saved blocking image and audio visible in the inactive editor after the source has a newer result', () => {
  const old = 'https://cdn.test/old.png', audio = 'https://cdn.test/voice.wav'
  const target = { ...createGenerationNode({ id: 'shot', kind: 'video' }),
    meta: { archetype: { id: 'libtv-seedance-25', modeId: 'multimodal' } },
    prompt: '[素材引用]\n' + [old, audio].map(encodeMention).join('\n') }
  const diagram = { ...createGenerationNode({ id: 'diagram', kind: 'image' }),
    meta: { blockingForVideoNodeId: 'shot', sceneDraftKey: 'shot-blocking:shot' },
    result: { type: 'image' as const, id: 'latest', url: 'https://cdn.test/new.png', createdAt: 2 },
    history: [{ type: 'image' as const, id: 'old', url: old, createdAt: 1 }] }
  const edges = [{ id: 'pinned', source: diagram.id, target: target.id, mode: 'character_ref' as const, viaPromptReference: true }]
  const first = inlineReferencePresentation(target, [target, diagram], edges)
  expect(first.map(row => [row.kind, row.url])).toEqual([['image', old], ['audio', audio]])
  expect(inlineReferencePresentation(target, [target, diagram, createGenerationNode({ id: 'unrelated', kind: 'text' })], edges)).toBe(first)
})

it('first and last image frames remain image thumbnails even though the first slot accepts videos', () => {
  const source = (id: string) => ({ ...createGenerationNode({ id, kind: 'image' }), result: { type: 'image' as const, url: `https://cdn.test/${id}.png`, createdAt: 1 } })
  const target = { ...createGenerationNode({ id: 'video', kind: 'video' }), meta: { archetype: { id: 'libtv-seedance-25', modeId: 'firstlast' } } }
  const result = inlineReferencePresentation(target, [source('first'), source('last'), target], [
    { id: '1', source: 'first', target: 'video', mode: 'first_frame' },
    { id: '2', source: 'last', target: 'video', mode: 'last_frame' },
  ])
  expect(result.map(fill => [fill.kind, fill.url])).toEqual([['image', 'https://cdn.test/first.png'], ['image', 'https://cdn.test/last.png']])
})
