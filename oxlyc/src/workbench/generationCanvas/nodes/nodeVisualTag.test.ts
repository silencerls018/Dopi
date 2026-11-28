import { describe, expect, it } from 'vitest'
import { canNodeUseAudioTag, canNodeUseVisualTag, readNodeAudioTag, readNodeVisualTag, resolveNodeLocalFile, withNodeAudioTag, withNodeVisualTag } from './nodeVisualTag'
import { withCategoryDefaultVisualTag } from '../model/nodeClassification'

describe('nodeVisualTag', () => {
  it('reads supported visual tags and ignores unknown persisted values', () => {
    expect(readNodeVisualTag({ meta: { visualTag: 'character' } })).toBe('character')
    expect(readNodeVisualTag({ meta: { visualTag: 'unknown' } })).toBeNull()
    expect(readNodeVisualTag({})).toBeNull()
  })

  it('adds and clears a tag without dropping unrelated metadata', () => {
    expect(withNodeVisualTag({ modelKey: 'demo' }, 'scene')).toEqual({ modelKey: 'demo', visualTag: 'scene', visualTagSource: 'manual' })
    expect(withNodeVisualTag({ modelKey: 'demo', visualTag: 'prop' }, null)).toEqual({ modelKey: 'demo', visualTagSource: 'manual' })
  })

  it('uses the current category as an image tag default without overriding manual choices', () => {
    expect(withCategoryDefaultVisualTag({ modelKey: 'demo' }, 'cast')).toEqual({
      modelKey: 'demo', visualTag: 'character', visualTagSource: 'category-default',
    })
    expect(withCategoryDefaultVisualTag({ visualTag: 'prop', visualTagSource: 'manual' }, 'cast')).toEqual({
      visualTag: 'prop', visualTagSource: 'manual',
    })
    expect(withCategoryDefaultVisualTag({ visualTagSource: 'manual' }, 'scene')).toEqual({ visualTagSource: 'manual' })
  })

  it('keeps video and audio out of semantic image classification', () => {
    expect(canNodeUseVisualTag({ kind: 'image', result: { id: 'i', type: 'image', createdAt: 1 } })).toBe(true)
    expect(canNodeUseVisualTag({ kind: 'video', result: { id: 'v', type: 'video', createdAt: 1 } })).toBe(false)
    expect(canNodeUseVisualTag({ kind: 'audio', result: { id: 'a', type: 'audio', createdAt: 1 } })).toBe(false)
    expect(canNodeUseVisualTag({ kind: 'asset', result: { id: 'v2', type: 'video', createdAt: 1 } })).toBe(false)
  })

  it('supports optional music and character-voice classification for audio nodes', () => {
    expect(canNodeUseAudioTag({ kind: 'audio', result: { id: 'a', type: 'audio', createdAt: 1 } })).toBe(true)
    expect(canNodeUseAudioTag({ kind: 'image', result: { id: 'i', type: 'image', createdAt: 1 } })).toBe(false)
    expect(readNodeAudioTag({ meta: { audioTag: 'voice' } })).toBe('voice')
    expect(readNodeAudioTag({ meta: { audioTag: 'unknown' } })).toBeNull()
    expect(withNodeAudioTag({ modelKey: 'demo' }, 'music')).toEqual({ modelKey: 'demo', audioTag: 'music' })
    expect(withNodeAudioTag({ modelKey: 'demo', audioTag: 'voice' }, null)).toEqual({ modelKey: 'demo' })
  })

  it('resolves the current local result for reveal-in-file-manager', () => {
    expect(resolveNodeLocalFile({ result: { id: 'r', type: 'image', url: 'oxlyc-local://asset/project-1/assets/generated/a.png', createdAt: 1 } })).toEqual({
      projectId: 'project-1',
      relativePath: 'assets/generated/a.png',
    })
    expect(resolveNodeLocalFile({ result: { id: 'r', type: 'image', url: 'https://example.com/a.png', createdAt: 1 } })).toBeNull()
  })
})
