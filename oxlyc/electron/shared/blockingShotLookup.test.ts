import { expect, it } from 'vitest'
import { createCanvasShotLookup, sceneBlockingCueKey } from './blockingShot'
import { emptyBlockingFrame, type SceneBlockingSnapshot } from './sceneBlocking'
import type { ShotDiagramEdge, ShotDiagramNode } from './shotBlockingAssetEdges'

function scene(): SceneBlockingSnapshot {
  return {
    sceneId: '1-2', readyA: false, readyB: false,
    record: {
      sceneId: '1-2', revision: 1, movement: '队长走向窗户', bindings: {},
      A: { ...emptyBlockingFrame(), description: '队长站在门口' },
      B: { ...emptyBlockingFrame(), description: '队长站在窗边' },
    },
  }
}

const video = (id: string, number: number) => ({ id, kind: 'video', title: '1-2 · 镜头 ' + number })
const picture = (id: string) => ({ id, type: 'image', url: 'oxlyc-local://asset/project/' + id + '.png' })
const diagram = (id: string) => ({
  id: 'draw-' + id, kind: 'image', result: picture(id),
  meta: { blockingForVideoNodeId: id, sceneDraftKey: 'shot-blocking:' + id },
})
const edge = (from: string, target: string) => ({ id: from + '-' + target, source: 'draw-' + from, target })

it('keeps aliases unique across independent takes and accepts siblings of one original', () => {
  const board = scene()
  board.record!.bindings = { draft: 'A', 'shot-number:2': 'B' }
  const original = { ...video('first', 1), meta: { sceneDraftKey: 'draft' } }
  const retry = { ...video('retry', 1), regeneratedFrom: original.id }
  const copy = { ...video('copy', 1), derivedFrom: retry.id }
  const second = video('second', 2)
  const nodes = [original, retry, copy, second, { ...second, id: 'other', title: '1-3 · 镜头 2' },
    { ...second, id: 'mirror', meta: { classificationMirrorOf: 'first' } }, { ...second, id: 'picture', kind: 'image' }]
  const lookup = createCanvasShotLookup(nodes, [], board)
  for (const shot of [original, retry, copy]) expect(lookup.usage(shot).phase).toBe('A')
  expect(lookup.usage(second).phase).toBe('B')
  expect(lookup.usage(nodes[4]).cue).toBe('')
  expect(lookup.usage(nodes[5]).cue).toBe('')

  const changed = createCanvasShotLookup([...nodes, { ...original, id: 'new' }, video('retake', 2)], [], board)
  expect(changed.usage(retry).cue).toBe('')
  expect(changed.usage(second).cue).toBe('')
  expect(lookup.usage(second).phase).toBe('B')
})

it('uses the previous cut only when still adjacent and scopes matching scripts to the current scene', () => {
  const board = scene()
  const first = { ...video('first', 1), prompt: '[剧本原文]\n队长站在门口。队长走到窗边。' }
  const second = video('second', 2)
  const third = video('third', 3)
  board.record!.shotEndpoints = {
    first: { end: 'script' },
    second: { start: { fromShotId: 'first' }, end: 'start' },
    third: { start: { fromShotId: 'second' } },
  }
  const shots = [third, first, second, { ...first, id: 'other', title: '1-3 · 镜头 1' }]
  const batch = createCanvasShotLookup(shots, [], board)
  expect(batch.usage(first).end).toContain('窗边')
  expect(batch.usage(second).endpoints.start).toMatchObject({ text: expect.stringContaining('窗边'), fromShotId: 'first' })
  expect(batch.usage(third).endpoints.start).toMatchObject({ text: expect.stringContaining('窗边'), fromShotId: 'second' })
  const duplicated = createCanvasShotLookup([...shots, { ...video('same', 4), prompt: first.prompt }], [], board)
  expect(duplicated.usage(third).endpoints.start.reason).toBe('no-position')
  const ambiguous = createCanvasShotLookup([...shots, video('repeat', 2)], [], board)
  expect(ambiguous.usage(third).endpoints.start.reason).toBe('not-adjacent')
})

it('distinguishes a pinned historical image, a removed diagram, a manual edge and an unrelated image', () => {
  const source = { ...diagram('one'), history: [picture('old')] }
  const pinned = { ...video('pinned', 2), prompt: '[素材引用]\n@[asset:' + encodeURIComponent(picture('old').url) + ']' }
  const endpoints = { startVideoId: 'one', endVideoId: 'one' }
  const link = { ...video('link', 3), meta: { shotBlockingEndpoints: endpoints } }
  const removed = { ...video('removed', 4), meta: { ...link.meta, shotBlockingRemovedReferenceUrls: [source.result.url] } }
  const manual = video('manual', 5)
  const other = video('other', 6)
  const nodes = [source, pinned, link, removed, manual, other, { id: 'regular', kind: 'image', result: picture('regular') }]
  const edges = [{ ...edge('one', 'link'), viaPromptReference: true }, { ...edge('one', 'removed'), viaPromptReference: true },
    edge('one', 'manual'), { id: 'edge', source: 'regular', target: 'other' }]
  const lookup = createCanvasShotLookup(nodes, edges, scene())
  expect([pinned, link, removed, manual, other].map(lookup.hasReadyDiagram)).toEqual([true, true, false, true, false])
  expect(createCanvasShotLookup(nodes, [], scene()).hasReadyDiagram(manual)).toBe(false)
})

it('bounds full-canvas reads to a constant number of passes for a batch of connected shots', () => {
  const board = scene()
  board.record!.bindings[sceneBlockingCueKey] = 'A'
  const shots = Array.from({ length: 80 }, (_, i) => ({
    ...video('v' + i, i + 1), meta: { shotBlockingReferenceMentions: true },
  }))
  const nodes: ShotDiagramNode[] = shots.flatMap(shot => [shot, diagram(shot.id)])
  const edges: ShotDiagramEdge[] = shots.map(shot => ({ ...edge(shot.id, shot.id), viaPromptReference: true }))
  let reads = 0
  function counted<T>(list: T[]) {
    return new Proxy(list, { get(target, key, receiver) {
      if (typeof key === 'string' && /^\d+$/.test(key)) reads++
      return Reflect.get(target, key, receiver)
    } })
  }
  const lookup = createCanvasShotLookup(counted(nodes), counted(edges), board)
  for (const shot of shots) {
    expect(lookup.usage(shot).phase).toBe('A')
    expect(lookup.hasReadyDiagram(shot)).toBe(true)
  }
  expect(reads).toBeLessThan(20 * (nodes.length + edges.length))
})
