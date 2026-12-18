import { describe, expect, it } from 'vitest'
import { buildDramaCardReference } from '../../../../electron/shared/drama/cardReference'
import { encodeMention } from '../../assets/promptMentions'
import type { GenerationCanvasNode } from './generationCanvasTypes'
import { magicBindings, releaseDeletedVideoBindings, restoreMagicReferenceNames } from './magicReferenceBindings'

const name = '伊森·科尔'
const file = 'oxlyc-local://asset/p/.oxlyc/media/earlier.png'
const plain = '[素材引用]\n@' + name + ' ；'
const row = { id: 'char-actor', canvasId: 'here', nodeId: 'removed', name, tag: name, imageUrl: file }
const video = (rows: unknown[], prompt = plain): GenerationCanvasNode => ({
  id: 'video', kind: 'video', title: '镜头', position: { x: 0, y: 0 }, prompt, meta: { videoAssetBindings: rows },
})
const deleted = (source: { nodeId: string; canvasId: string }) => source.nodeId === row.nodeId && source.canvasId === row.canvasId

describe('legacy shot bindings without graph edges', () => {
  it.each([plain, '@' + name, '[参考图锚定]\n@' + name + ' 作为角色参考图'])(
    'releases the deleted source of a bare name in %s and keeps same-name siblings', prompt => {
      const sibling = { ...row, nodeId: 'other' }
      const anotherCanvas = { ...row, canvasId: 'elsewhere' }
      const original = video([row, sibling, anotherCanvas], prompt)
      const released = releaseDeletedVideoBindings(original, deleted)
      expect(released.prompt).toBe(prompt)
      expect(released.meta?.videoAssetBindings).toEqual([sibling, anotherCanvas])
      expect(original.meta?.videoAssetBindings).toEqual([row, sibling, anotherCanvas])
      expect(releaseDeletedVideoBindings(released, deleted)).toBe(released)
    },
  )

  it('can target a known deleted remote source, without guessing which canvas owns a local ID', () => {
    const remote = { ...row, canvasId: 'there', id: 'node:there:removed' }
    const target = video([row, remote])
    expect(releaseDeletedVideoBindings(target, () => false)).toBe(target)
    const released = releaseDeletedVideoBindings(target, source => source.canvasId === remote.canvasId && source.nodeId === remote.nodeId)
    expect(released.meta?.videoAssetBindings).toEqual([row])
  })

  it('does not change fixed files, versions, user-selected aliases, or precise chips', () => {
    const protectedRows = [
      { ...row, referencePolicy: 'pinned' }, { ...row, imageVersionId: 'v1' }, { ...row, id: row.id + ':image:version' },
      { ...row, replacesCardId: 'other' }, { ...row, name: '伊森·科尔（礼服）' }, { ...row, nodeId: undefined },
      { ...row, imageUrl: undefined },
    ]
    const selected = video(protectedRows)
    expect(releaseDeletedVideoBindings(selected, deleted)).toBe(selected)
    for (const chip of [encodeMention(file), '@[asset:' + file + ']', encodeMention(buildDramaCardReference('p', row.id, name))]) {
      const shot = video([row], plain + '\n' + chip)
      expect(releaseDeletedVideoBindings(shot, deleted)).toBe(shot)
    }
    const different = video([row], '[素材引用]\n@' + name + '-1；\n[剧本原文]\n@' + name)
    expect(releaseDeletedVideoBindings(different, deleted)).toBe(different)
  })
})

describe('cross-canvas loss of a linked source', () => {
  const remote = { ...row, canvasId: 'there' }
  const lost = new Map([[file, { name, removedNodeId: remote.nodeId, removedCanvasId: remote.canvasId, removedKind: 'image' as const }]])
  const marker = encodeMention(file)
  const binding = { name, canvasId: remote.canvasId, nodeId: remote.nodeId, url: file, ordinal: 0, addedName: true }

  it('returns a remote chip to a plain name and removes the old file binding exactly once', () => {
    const target = video([remote], plain.replace('@' + name, marker + ' ' + name))
    target.meta!.magicReferenceBindings = [binding]
    const restored = restoreMagicReferenceNames(target, lost, [])
    expect(restored.prompt).toBe(plain)
    expect(restored.meta).toMatchObject({ magicReferenceBindings: [], videoAssetBindings: [],
      magicReferencePendingChoices: [{ name, mediaKind: 'image' }] })
    expect(restoreMagicReferenceNames(restored, lost, [])).toBe(restored)
  })

  it.each(['', '重写镜头'])('drops a stale direct link even after its chip was removed in %s', prompt => {
    const pinned = { ...remote, id: remote.id + ':image:version' }
    const target = video([remote, row, pinned], prompt)
    target.meta!.magicReferenceBindings = [binding]
    const restored = restoreMagicReferenceNames(target, lost, [])
    expect(restored.prompt).toBe(prompt)
    expect(magicBindings(restored)).toEqual([])
    expect(restored.meta?.videoAssetBindings).toEqual([row, pinned])
    expect(restored.meta?.magicReferencePendingChoices).toBeUndefined()
    expect(restoreMagicReferenceNames(restored, lost, [])).toBe(restored)
  })

  it('leaves the same file on another canvas and a manually uploaded chip in place', () => {
    const sibling = { ...binding, canvasId: row.canvasId, ordinal: 1 }
    const target = video([remote, row], marker + ' ' + name + '；' + marker + '；' + marker)
    target.meta!.magicReferenceBindings = [binding, sibling]
    const restored = restoreMagicReferenceNames(target, lost, [])
    expect(restored.prompt).toBe('@' + name + '；' + marker + '；' + marker)
    expect(magicBindings(restored)).toEqual([{ ...sibling, ordinal: 0 }])
    expect(restored.meta?.videoAssetBindings).toEqual([row])
    expect(restoreMagicReferenceNames(restored, lost, [])).toBe(restored)
  })
})
