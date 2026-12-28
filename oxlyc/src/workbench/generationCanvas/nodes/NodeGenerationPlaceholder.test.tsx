import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, it, vi } from 'vitest'
import '../../../i18n'
import { encodeMention } from '../../assets/promptMentions'
import type { GenerationCanvasEdge, GenerationCanvasNode } from '../model/generationCanvasTypes'
import { NodeGenerationPlaceholder } from './NodeGenerationPlaceholder'
import { createPromptMentionSelector } from './useNodeDisplayPrompt'
import * as numbering from './referenceNumbering'

const graph = vi.hoisted(() => ({ nodes: [] as GenerationCanvasNode[], edges: [] as GenerationCanvasEdge[] }))
const canRun = vi.hoisted(() => vi.fn(() => false))
vi.mock('../runner/generationRunController', () => ({ canRunGenerationNode: canRun }))
vi.mock('../store/generationCanvasStore', () => ({
  useGenerationCanvasStore: (select: (state: typeof graph) => unknown) => select(graph),
}))

const a = 'https://example.test/a.png'
const b = 'https://example.test/b.png'
const audio = 'https://example.test/voice.mp3'
const image: GenerationCanvasNode = { id: 'pic', kind: 'image', title: '', position: { x: 0, y: 0 },
  result: { id: 'r', type: 'image', url: b, createdAt: 1 } }
const video: GenerationCanvasNode = { id: 'shot', kind: 'video', title: '', position: { x: 200, y: 0 },
  prompt: '参考  ' + encodeMention(a) + '\n\n声音 ' + encodeMention(audio),
  meta: { archetype: { id: 'sixhome-video', modeId: 'reference' }, referenceImageUrls: [a], referenceAudioUrls: [audio] } }
const tail: GenerationCanvasEdge = { id: 'link', source: image.id, target: video.id, mode: 'last_frame', order: 0 }

afterEach(() => {
  graph.nodes = []
  graph.edges = []
  vi.restoreAllMocks()
  canRun.mockReset()
})

it('skips reference resolution for plain text, hidden panels and invitations and keeps prompt whitespace', () => {
  const resolve = vi.spyOn(numbering, 'resolveReferenceNumbering')
  const prompt = '两行  保留空白\n\n  第二行'
  const plain = { ...image, prompt, result: undefined }
  expect(renderToStaticMarkup(<NodeGenerationPlaceholder node={plain} inline={false} selected={false} />)).toContain(prompt)
  expect(renderToStaticMarkup(<NodeGenerationPlaceholder node={video} inline={false} selected />)).toBe('')
  expect(renderToStaticMarkup(<NodeGenerationPlaceholder node={video} inline selected={false} />)).toContain('generation-node-invitation')
  expect(resolve).not.toHaveBeenCalled()
  expect(canRun).not.toHaveBeenCalled()
})

it('distinguishes image and video invitations without changing the short phrase on selection', () => {
  const render = (kind: GenerationCanvasNode['kind'], selected = false) =>
    renderToStaticMarkup(<NodeGenerationPlaceholder node={{ ...video, kind }} inline selected={selected} />)
  const still = render('image')
  const movie = render('video')
  expect(still).toContain('data-empty-media="image"')
  expect(movie).toContain('data-empty-media="video"')
  expect(render('video', true)).toBe(movie)
  expect(still.replace(/<[^>]*>/g, '')).toBe(movie.replace(/<[^>]*>/g, ''))
  for (const kind of ['character', 'scene', 'keyframe'] as const) expect(render(kind)).toBe(still)
})

it('distinguishes missing and connected first frames and shows the numbered prompt when ready', () => {
  graph.nodes = [image, video]
  const render = (inline: boolean) => renderToStaticMarkup(<NodeGenerationPlaceholder node={video} inline={inline} selected={false} />)
  expect(render(false)).toContain('作为首帧')
  graph.edges = [tail]
  expect(render(true)).toContain('等待其生成完成')
  expect(render(true)).not.toContain('data-empty-media')
  canRun.mockReturnValueOnce(true)
  expect(render(true)).toContain('参考  @图1\n\n声音 @音频1')
})

it('keeps numbered references stable on unrelated changes but updates on a new source result or disconnected edge', () => {
  const select = createPromptMentionSelector(video)
  const resolve = vi.spyOn(numbering, 'resolveReferenceNumbering')
  const initial = { nodes: [video, image], edges: [tail] }
  const refs = select(initial)
  expect(refs).toContainEqual({ url: b, kind: 'image', index: 2, label: '图' })
  expect(refs).toContainEqual({ url: audio, kind: 'audio', index: 1, label: '音频' })
  expect(select({ ...initial })).toBe(refs)
  expect(resolve).toHaveBeenCalledTimes(1)
  const pending = { ...image, id: 'pending', status: 'running' as const }
  expect(select({ ...initial, nodes: [...initial.nodes, pending] })).toBe(refs)
  expect(select({ ...initial, nodes: [video, { ...image, position: { x: 30, y: 5 } }] })).toBe(refs)
  const nextUrl = 'https://example.test/replaced.png'
  const nodes = [video, { ...image, result: { ...image.result!, url: nextUrl } }]
  const updated = select({ ...initial, nodes })
  expect(updated).toContainEqual({ url: nextUrl, kind: 'image', index: 2, label: '图' })
  expect(select({ nodes, edges: [] })).toEqual(refs.filter(ref => ref.url !== b))
})
