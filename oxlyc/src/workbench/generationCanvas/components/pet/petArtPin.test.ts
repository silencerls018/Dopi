import { afterEach, expect, it, vi } from 'vitest'
import type { GenerationCanvasNode, GenerationNodeResult } from '../../model/generationCanvasTypes'
import { artPinKey, makeArtPin, pinnedIllustration, readArtPin, saveArtPin } from './petArtPin'

const image: GenerationNodeResult = {
  id: 'task-id', type: 'image', createdAt: 5, url: 'oxlyc-local://asset/p1/art/secret.png',
  providerUrl: 'https://vendor.example/private?token=secret', thumbnailUrl: 'data:image/png;base64,private',
  provenance: { timestamp: 5, prompt: 'private text' },
}
const node: GenerationCanvasNode = {
  id: 'n1', title: 'private node', kind: 'image', position: { x: 40, y: 90 }, result: image,
}
const page = { kind: 'garden', variant: 1, heart: false } as const
const project = 'p1'
const key = artPinKey(project, 'c1', page)
const pin = makeArtPin(project, node)!

afterEach(() => { vi.unstubAllGlobals() })

it('scopes the link to the page variant, project and canvas regardless of a changed stamp', () => {
  expect(artPinKey(project, 'c1', { ...page, heart: true })).toBe(key)
  expect(artPinKey(project, 'c1', { ...page, variant: 0 })).not.toBe(key)
  expect(artPinKey(project, 'c1', { ...page, kind: 'lantern' })).not.toBe(key)
  expect(artPinKey(project, 'c2', page)).not.toBe(key)
  expect(artPinKey('p2', 'c1', page)).not.toBe(key)
  expect(artPinKey('x-y', 'z', page)).not.toBe(artPinKey('x', 'y-z', page))
  expect(artPinKey('', 'c1', page)).toBe('')
})

it('keeps only a node reference and version checksum, supports cancellation and handles unavailable storage', () => {
  const store = new Map<string, string>()
  const localStorage = {
    getItem: (k: string) => store.get(k),
    setItem: (k: string, value: string) => store.set(k, value),
    removeItem: (k: string) => store.delete(k),
  }
  vi.stubGlobal('window', { localStorage })
  expect(saveArtPin(key, pin)).toBe(true)
  expect(readArtPin(key)).toEqual(pin)
  expect(store.get(key)).not.toMatch(/private|secret|data:image|task-id|url|prompt|http/)
  expect(saveArtPin(key)).toBe(true)
  expect(readArtPin(key)).toBeUndefined()
  for (const damaged of ['null', '{}', 'bad json', '{"nodeId":"n1","version":""}', 'x'.repeat(1800)]) {
    store.set(key, damaged)
    expect(readArtPin(key)).toBeUndefined()
  }
  vi.stubGlobal('window', { get localStorage() { throw new Error('unavailable') } })
  expect(readArtPin(key)).toBeUndefined()
  expect(saveArtPin(key, pin)).toBe(false)
  expect(saveArtPin(key)).toBe(false)
})

it('preserves the original result after reruns without promoting it or using a replacement', () => {
  const newer = { ...image, id: 'other', url: 'oxlyc-local://asset/p1/art/new.png' }
  const reloaded = { ...node, result: newer, history: [newer, { ...image }] }
  expect(pinnedIllustration(project, pin, reloaded)).toEqual(image)
  expect(reloaded.result).toBe(newer)
  expect(pinnedIllustration(project, pin, { ...reloaded, history: [newer] })).toBeUndefined()
  expect(pinnedIllustration(project, pin, { ...node, id: 'n2' })).toBeUndefined()
  expect(pinnedIllustration(project, pin)).toBeUndefined()
  expect(pinnedIllustration(project, pin, { ...node, result: { ...image, url: newer.url } })).toBeUndefined()
  expect(pinnedIllustration(project, pin, { ...node, result: { ...image, createdAt: 6 } })).toBeUndefined()
})

it('never offers a missing, failed, foreign or non-image result', () => {
  expect(makeArtPin(project, { ...node, result: undefined })).toBeUndefined()
  expect(makeArtPin(project, { ...node, result: { ...image, type: 'video' } })).toBeUndefined()
  expect(makeArtPin(project, { ...node, result: { ...image, downloadStatus: 'failed' } })).toBeUndefined()
  expect(makeArtPin('p2', node)).toBeUndefined()
  expect(makeArtPin(project, { ...node, result: { ...image, thumbnailUrl: 'oxlyc-local://asset/p2/foreign.png' } })).toBeUndefined()
  expect(pinnedIllustration('p2', pin, node)).toBeUndefined()
})
