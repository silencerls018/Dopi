import { describe, expect, it } from 'vitest'
import type { DramaVideoAsset } from '../../../electron/shared/drama/videoAssetDirectory'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { buildMentionCandidates } from '../generationCanvas/nodes/mentionCandidates'
import { buildProjectReferenceCandidates, findMagicReferenceIntents } from '../generationCanvas/nodes/magicReferenceLinks'
import { dramaReferenceAssets, withDramaVideoReferences } from './useDramaVideoReferences'
import { canvasNodeToAssetRefs, type AssetRef } from './assetTypes'

const firstUrl = 'oxlyc-local://asset/p/first.png'
const nextUrl = 'oxlyc-local://asset/p/next.png'
const original: DramaVideoAsset = { id: 'root', name: '林岚', aliases: ['岚姐'], category: 'character', sceneIds: ['1-1'], canvasIds: [] }
const old = { ...original, id: 'root:image:a', sourceAssetId: 'root', name: '林岚-1', aliases: [], imageUrl: firstUrl }
const current = { ...original, imageUrl: nextUrl, imageVersionId: 'root:image:b' }
const node: GenerationCanvasNode = { id: 'old-node', kind: 'asset', title: '林岚', position: { x: 0, y: 0 },
  meta: { dramaAssetId: 'root', dramaDisplayName: '林岚', referenceTag: '@林岚', referenceAliases: ['岚姐', '仅本镜头'] },
  result: { type: 'image', id: 'a', url: firstUrl, createdAt: 1 } }
const target: GenerationCanvasNode = { id: 'shot', kind: 'video', title: '镜头', position: { x: 0, y: 0 } }
function references(rows: DramaVideoAsset[]) {
  return dramaReferenceAssets('p', rows).map(asset => ({ id: asset.id, name: asset.name, url: asset.renderUrl,
    kind: asset.kind, dramaAsset: asset.dramaAsset }))
}
function magic(rows: DramaVideoAsset[], local = node) {
  return buildProjectReferenceCandidates({ activeCanvasId: 'canvas', currentNodes: [local], targetNodeId: target.id, canvases: [], projectAssets: references(rows) })
}

describe('video reference directory consumers', () => {
  it('only publishes image-bearing versions owned by this project, keeping distinct names for a shared file', () => {
    const neighbor = { ...old, id: 'another', sourceAssetId: undefined, name: '道具' }
    const assets = dramaReferenceAssets('p', [original, old, neighbor, { ...current, imageUrl: 'oxlyc-local://asset/q/next.png' }])
    const raw: AssetRef = { id: 'file', kind: 'image', name: 'first.png', renderUrl: firstUrl, source: 'project', origin: { source: 'project', projectId: 'p', relativePath: 'first.png' } }
    expect(withDramaVideoReferences([raw], assets).map(asset => asset.name)).toEqual(['林岚-1', '道具'])
    expect(withDramaVideoReferences([raw], [])).toEqual([raw])
  })

  it('shows the actual old image by its current version name in @, and searches the working image by its aliases', () => {
    const libraryAssets = references([current, old])
    const search = (query: string) => buildMentionCandidates({ target, nodes: [node], edges: [], libraryAssets, query, currentLabel: () => '' })
    expect(search('').map(({ label, url }) => [label, url])).toEqual([['林岚-1', firstUrl], ['林岚', nextUrl]])
    expect(search('岚姐').map(row => row.url)).toEqual([nextUrl])
  })

  it('uses an explicitly chosen canvas title even when the library reassigns that name to a newer image', () => {
    const renamed = { ...node, meta: { ...node.meta, canvasTitleOverride: true } }
    const versions = [current, old]
    const assets = withDramaVideoReferences(canvasNodeToAssetRefs(renamed), dramaReferenceAssets('p', versions))
    expect(assets.find(row => row.source === 'canvas')?.name).toBe('林岚')
    const choices = buildMentionCandidates({ target, nodes: [renamed], edges: [], libraryAssets: references(versions),
      query: '林岚', currentLabel: () => '' })
    expect(choices.map(row => row.url)).toEqual([firstUrl])
    const [intent] = findMagicReferenceIntents('@林岚', magic(versions, renamed))
    expect(intent.candidates.map(row => row.url)).toEqual([firstUrl])
  })

  it('keeps manual scene names but resolves official names, numbered aliases and prior version IDs to their actual image', () => {
    const candidates = magic([current, old], { ...node, title: '镜头专用名' })
    const intents = findMagicReferenceIntents('@林岚；@林岚-1；@岚姐；@镜头专用名', candidates)
    expect(intents.map(intent => [intent.name, [...new Set(intent.candidates.map(row => row.url))]])).toEqual([
      ['林岚', [nextUrl]], ['林岚-1', [firstUrl]], ['岚姐', [nextUrl]], ['镜头专用名', [firstUrl]],
    ])
    const pinned = findMagicReferenceIntents('@林岚-7', candidates, [], [{ id: 'root:image:b', name: '林岚-7' }])
    expect(pinned[0].candidates.map(row => row.url)).toEqual([nextUrl])
    expect(node.title).toBe('林岚')
  })

  it('does not revive an unnumbered name from a stale scene node when no working version is assigned', () => {
    const candidates = magic([original, old])
    expect(findMagicReferenceIntents('@林岚；@岚姐；@林岚-1', candidates).map(intent => intent.name)).toEqual(['林岚-1'])
    expect(findMagicReferenceIntents('@仅本镜头', candidates)[0].candidates[0].url).toBe(firstUrl)
  })
})
