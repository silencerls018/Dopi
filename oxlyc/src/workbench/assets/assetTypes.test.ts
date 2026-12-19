import { describe, it, expect } from 'vitest'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import type { WorkspaceFileNode } from '../../../electron/workspace/workspaceFileIndex'
import { audioAssetPaletteKey, canvasNodeToAssetRefs, workspaceNodeToAssetRef, flattenWorkspaceFiles, filterAssets, moveArrayItem } from './assetTypes'
import type { AssetRef } from './assetTypes'

const canvasNode = (overrides: Partial<GenerationCanvasNode>): GenerationCanvasNode =>
  ({ id: 'n1', title: '', ...overrides } as GenerationCanvasNode)

const wsNode = (overrides: Partial<WorkspaceFileNode>): WorkspaceFileNode =>
  ({ id: '', name: '', relativePath: '', kind: 'file', ...overrides } as WorkspaceFileNode)

describe('canvasNodeToAssetRefs', () => {
  it('keeps the primary sound tied to its node across boards and historical takes independent', () => {
    const ref = { id: 'board:node:take', ownerNodeId: 'node', ownerResultId: 'take' }
    expect(audioAssetPaletteKey(ref)).toBe('node')
    expect(audioAssetPaletteKey({ ...ref, id: 'node:take' })).toBe('node')
    expect(audioAssetPaletteKey({ ...ref, isHistoricalResult: true })).toBe('node:take')
    expect(audioAssetPaletteKey({ id: 'music.wav' })).toBe('music.wav')
  })
  it('maps every unique image result, carrying node and result identity', () => {
    const refs = canvasNodeToAssetRefs(
      canvasNode({ id: 'n1', title: '日落', result: { id: 'r1', type: 'image', url: 'oxlyc-local://asset/p/a.png' } as never }),
    )
    expect(refs).toHaveLength(1)
    expect(refs[0]).toMatchObject({
      id: 'n1:r1',
      kind: 'image',
      name: '日落',
      renderUrl: 'oxlyc-local://asset/p/a.png',
      ownerNodeId: 'n1',
      ownerResultId: 'r1',
      source: 'canvas',
      origin: { source: 'canvas', nodeId: 'n1', resultId: 'r1' },
    })
  })

  it('skips text results and nodes without a url', () => {
    expect(canvasNodeToAssetRefs(canvasNode({ result: { id: 'r', type: 'text', text: 'hi' } as never }))).toEqual([])
    expect(canvasNodeToAssetRefs(canvasNode({ result: { id: 'r', type: 'image' } as never }))).toEqual([])
    expect(canvasNodeToAssetRefs(canvasNode({}))).toEqual([])
  })

  it('falls back to thumbnailUrl when url is absent and defaults name to kind', () => {
    const ref = canvasNodeToAssetRefs(canvasNode({ result: { id: 'r', type: 'video', thumbnailUrl: 'oxlyc-local://t.jpg' } as never }))[0]
    expect(ref?.renderUrl).toBe('oxlyc-local://t.jpg')
    expect(ref?.name).toBe('video')
  })

  it('includes non-primary history results once', () => {
    const first = { id: 'r1', type: 'image', url: 'a.png', createdAt: 1 } as never
    const second = { id: 'r2', type: 'image', url: 'b.png', createdAt: 2 } as never
    const refs = canvasNodeToAssetRefs(canvasNode({ result: first, history: [first, second] }))
    expect(refs.map((ref) => ref.ownerResultId)).toEqual(['r1', 'r2'])
  })

  it('keeps undated legacy images available without losing dated results from the same node', () => {
    const refs = canvasNodeToAssetRefs(canvasNode({
      result: { id: 'broken', type: 'image', url: 'broken.png', createdAt: 1e20 },
      history: [{ id: 'dated', type: 'image', url: 'dated.png', createdAt: Date.UTC(2026, 11, 18) }],
    }))
    expect(refs.map(ref => ref.updatedAt)).toEqual([undefined, '2026-12-18T00:00:00.000Z'])
  })

  it('carries semantic tags only on image assets', () => {
    const taggedImage = canvasNodeToAssetRefs(canvasNode({
      meta: { visualTag: 'character' },
      result: { id: 'image', type: 'image', url: 'character.png', createdAt: 1 },
    }))[0]
    const taggedVideo = canvasNodeToAssetRefs(canvasNode({
      meta: { visualTag: 'scene' },
      result: { id: 'video', type: 'video', url: 'scene.mp4', createdAt: 1 },
    }))[0]
    expect(taggedImage.semanticTag).toBe('character')
    expect(taggedVideo.semanticTag).toBeUndefined()
  })

  it('carries optional audio categories only on audio assets', () => {
    const voice = canvasNodeToAssetRefs(canvasNode({
      meta: { audioTag: 'voice' },
      result: { id: 'voice', type: 'audio', url: 'voice.wav', createdAt: 1 },
    }))[0]
    const image = canvasNodeToAssetRefs(canvasNode({
      meta: { audioTag: 'music' },
      result: { id: 'image', type: 'image', url: 'cover.png', createdAt: 1 },
    }))[0]
    expect(voice.audioTag).toBe('voice')
    expect(image.audioTag).toBeUndefined()
  })
})

describe('workspaceNodeToAssetRef', () => {
  it('derives a oxlyc-local url and keeps project origin', () => {
    const ref = workspaceNodeToAssetRef(wsNode({ name: 'a.png', relativePath: 'refs/a.png', kind: 'image', size: 123 }), 'proj1')
    expect(ref?.kind).toBe('image')
    expect(ref?.renderUrl.startsWith('oxlyc-local://asset/')).toBe(true)
    expect(ref?.origin).toEqual({ source: 'project', projectId: 'proj1', relativePath: 'refs/a.png' })
    expect(ref?.size).toBe(123)
  })

  it('skips non-asset kinds (directory / document / text)', () => {
    expect(workspaceNodeToAssetRef(wsNode({ kind: 'directory' }), 'p')).toBeNull()
    expect(workspaceNodeToAssetRef(wsNode({ kind: 'document' }), 'p')).toBeNull()
    expect(workspaceNodeToAssetRef(wsNode({ kind: 'text' }), 'p')).toBeNull()
  })

  it('keeps audio and video', () => {
    expect(workspaceNodeToAssetRef(wsNode({ relativePath: 'a.mp3', kind: 'audio' }), 'p')?.kind).toBe('audio')
    expect(workspaceNodeToAssetRef(wsNode({ relativePath: 'a.mp4', kind: 'video' }), 'p')?.kind).toBe('video')
  })
})

describe('filterAssets', () => {
  const ref = (over: Partial<AssetRef>): AssetRef =>
    ({ id: '', kind: 'image', name: '', renderUrl: '', source: 'project', origin: { source: 'project', projectId: 'p', relativePath: '' }, ...over } as AssetRef)
  const pool = [
    ref({ id: '1', name: '日落.png', kind: 'image' }),
    ref({ id: '2', name: 'clip.mp4', kind: 'video' }),
    ref({ id: '3', name: 'bgm.mp3', kind: 'audio' }),
  ]

  it('keeps everything when no opts', () => {
    expect(filterAssets(pool).map((a) => a.id)).toEqual(['1', '2', '3'])
  })

  it('filters by accept kinds', () => {
    expect(filterAssets(pool, { accept: ['image'] }).map((a) => a.id)).toEqual(['1'])
    expect(filterAssets(pool, { accept: ['image', 'video'] }).map((a) => a.id)).toEqual(['1', '2'])
  })

  it('filters by case-insensitive name query', () => {
    expect(filterAssets(pool, { query: 'CLIP' }).map((a) => a.id)).toEqual(['2'])
    expect(filterAssets(pool, { query: '日落' }).map((a) => a.id)).toEqual(['1'])
  })

  it('combines accept + query', () => {
    expect(filterAssets(pool, { accept: ['audio'], query: 'mp' }).map((a) => a.id)).toEqual(['3'])
  })
})

describe('moveArrayItem (tile 重排)', () => {
  it('把一项从 from 移到 to', () => {
    expect(moveArrayItem(['a', 'b', 'c'], 0, 2)).toEqual(['b', 'c', 'a'])
    expect(moveArrayItem(['a', 'b', 'c'], 2, 0)).toEqual(['c', 'a', 'b'])
    expect(moveArrayItem(['a', 'b', 'c'], 0, 1)).toEqual(['b', 'a', 'c'])
  })
  it('同位/越界 → 内容不变', () => {
    expect(moveArrayItem(['a', 'b'], 1, 1)).toEqual(['a', 'b'])
    expect(moveArrayItem(['a', 'b'], 0, 5)).toEqual(['a', 'b'])
  })
  it('不改原数组', () => {
    const arr = ['a', 'b', 'c']
    moveArrayItem(arr, 0, 2)
    expect(arr).toEqual(['a', 'b', 'c'])
  })
})

describe('flattenWorkspaceFiles', () => {
  it('flattens nested directories depth-first', () => {
    const tree: WorkspaceFileNode[] = [
      wsNode({ relativePath: 'a.png', kind: 'image' }),
      wsNode({
        relativePath: 'sub',
        kind: 'directory',
        children: [wsNode({ relativePath: 'sub/b.png', kind: 'image' })],
      }),
    ]
    const flat = flattenWorkspaceFiles(tree)
    expect(flat.map((n) => n.relativePath)).toEqual(['a.png', 'sub', 'sub/b.png'])
  })
})
