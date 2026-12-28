import { expect, it } from 'vitest'
import { shotBlockingSourceTitle } from '../../../../electron/shared/shotBlockingLinks'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { drawingSource, shotDrawingGraph } from './shotDrawingGraph'

const video = (id: string, title: string): GenerationCanvasNode => ({
  id, title, kind: 'video', position: { x: 0, y: 0 },
})
const result = (id: string) => ({ type: 'image' as const, id, url: 'file:///' + id + '.png', createdAt: 1 })
const drawing = (id: string, meta: Record<string, unknown> = {}): GenerationCanvasNode => ({
  id: 'd' + id, title: '站位', kind: 'image', position: { x: 520, y: 0 }, result: result(id),
  meta: { blockingForVideoNodeId: id, sceneDraftKey: 'shot-blocking:' + id, ...meta },
})
const edit = (id: string, base: string) => ({
  ...drawing(id, { blockingBaseImageNodeId: 'd' + base, blockingBaseResultId: base }), references: [result(base).url!],
})
const shots = [video('a', '1-3 · 01 雨夜（23秒）'), video('b', '1-3 · 02 进门（9s）'), video('c', 'N03 关门')]

it('labels old cards and follows actual edits, independently of shot numbers, array order or coordinates', () => {
  const nodes = [...shots, edit('a', 'c'), drawing('c'), edit('b', 'a')]
  const original = structuredClone(nodes)
  const wires = [{ id: 'wire', source: 'da', target: 'b' }]
  const { edges, captions } = shotDrawingGraph(nodes, wires)
  expect(captions.get('dc')).toMatchObject({ role: 'first', shot: 'N03', next: ['da'] })
  expect(captions.get('da')).toMatchObject({ title: '1-3 · 01 雨夜 · 站位图', shot: '01', role: 'middle' })
  expect(captions.get('db')).toMatchObject({ title: '1-3 · 02 进门 · 站位图', role: 'last' })
  expect(edges.map(edge => [edge.source, edge.target])).toEqual([['da','b'], ['dc','da'], ['da','db']])
  expect(drawingSource(edges[1])).toMatchObject({ mode: 'base', pending: false, historical: false })
  expect(shotBlockingSourceTitle({ ...nodes[3], title: captions.get('da')?.title }, shots[0])).toBe('1-3 · 01 雨夜 · 站位图')
  expect(nodes).toEqual(original)
  expect(wires).toHaveLength(1)
})

it('keeps reuse, unfinished branches, new locations and user titles distinct', () => {
  const plan = { ...drawing('b', { shotBlockingPending: { mode: 'edit', sourceVideoId: 'a' } }), result: undefined }
  const copy = { ...drawing('c', { shotBlockingReuse: { imageNodeId: 'da', videoId: 'a', resultId: 'a' } }), result: result('a') }
  const nodes = [...shots, { ...drawing('a'), title: '保留自定义' }, plan, copy, drawing('d', { shotBlockingNewSpace: '天台' })]
  const { edges, captions } = shotDrawingGraph(nodes, [])
  expect(captions.get('da')).toMatchObject({ role: 'first', title: '保留自定义', next: ['db', 'dc'] })
  expect(captions.get('dd')).toMatchObject({ role: 'first', next: [] })
  expect(edges.map(drawingSource)).toMatchObject([{ mode: 'base', pending: true }, { mode: 'reuse', pending: false }])
})

it('does not invent a source from endpoints, missing cards, a manually changed file or mirrors', () => {
  const nodes = [...shots, drawing('a'), { ...edit('b','a'), references: ['file:///different.png'] },
    edit('c','missing'), drawing('d', { classificationMirrorOf: 'da' })]
  nodes[0] = { ...nodes[0], meta: { shotBlockingEndpoints: { startVideoId: 'b', endVideoId: 'c' } } }
  const { edges, captions } = shotDrawingGraph(nodes, [])
  expect(edges).toEqual([])
  expect(captions.has('dd')).toBe(false)
  expect(captions.get('db')?.missing).toBe(true)
  expect(captions.get('dc')?.role).toBe('unknown')
})

it('shows a pinned historical base and never covers an existing manual edge with a second wire', () => {
  const nodes = [...shots, { ...drawing('a'), result: result('new'), history: [result('a')] }, edit('b','a')]
  const wires = [{ id: 'manual', source: 'da', target: 'db' }]
  const { edges, captions } = shotDrawingGraph(nodes, wires)
  expect(captions.get('db')?.source?.historical).toBe(true)
  expect(edges).toBe(wires)
  expect(drawingSource(edges[0])).toBeUndefined()
})
