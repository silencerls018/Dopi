import { describe, expect, it } from 'vitest'
import { dramaVideoAssetDirectory, removedDramaAssets, type DramaVideoAsset } from '../../../electron/shared/drama/videoAssetDirectory'
import { retainedMedia } from './useAssetBrowserPool'
import { mergeVideoAssetCatalog } from '../project/videoAssetCatalog'
import { resolveVideoAssetPrompt } from '../project/videoAssetPrompts'
import { addManualAsset } from '../../../electron/shared/drama/sceneSupplements'
import type { DramaLibrary } from '../../../electron/shared/drama/model'
import { sceneCharacterLooks } from '../project/videoAssetCatalog'
import { manualReferenceIntents } from '../generationCanvas/nodes/manualMagicReferences'
import { manualLinkCandidate, offersReferenceChoice } from '../generationCanvas/nodes/manualReferenceReport'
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
  const empty: DramaLibrary = { version: 1, title: '新项目', assets: [], scenes: [] }

  it.each([['scene', '老车站', '夜晚'], ['prop', '青铜剑', '破损'], ['character', '林岚', '淋雨']] as const)(
    'uses a manual %s state for that episode only, even with the original on the canvas', (category, name, variant) => {
      const scenes = ['1-1', '2-1'].map(id => ({ id, name: id, fragments: [] }))
      const base = addManualAsset({ ...empty, scenes }, { category, name }, ['1-1', '2-1'], '')
      const version = name + '（' + variant + '）'
      const state = addManualAsset(base.library, { category, name: version, variant, lookKind: 'state', lookOfId: base.assetId }, ['2-1'], '')
      const cards = dramaVideoAssetDirectory({ library: state.library, generation: {
        [base.assetId]: { selected: { projectId: 'p', url: firstUrl } },
        [state.assetId]: { selected: { projectId: 'p', url: nextUrl } },
      } }, 'p')
      const local = { ...node, title: name, meta: { dramaAssetId: base.assetId, dramaDisplayName: name, assetType: category } }
      const shot = { ...target, prompt: '@' + name }
      for (const [scene, id, url] of [['1-1', base.assetId, firstUrl], ['2-1', state.assetId, nextUrl]]) {
        const sceneLooks = sceneCharacterLooks(cards, 'canvas', scene)
        expect(sceneLooks.get(name)).toEqual(new Set([id]))
        const [intent] = manualReferenceIntents(shot, [shot, local], [], magic(cards, local), sceneLooks, 'p')
        if (category === 'character') {
          expect(offersReferenceChoice(intent)).toBe(true)
          expect(intent.candidates[0]).toMatchObject({ url, roleLook: { recommended: true } })
          expect(intent.candidates.map(row => row.url)).toEqual([url, url === firstUrl ? nextUrl : firstUrl])
        } else expect(manualLinkCandidate(intent)?.url).toBe(url)
        const catalog = mergeVideoAssetCatalog(cards, [{ id: 'canvas', name: scene, nodes: [local] }])
        const resolve = (tag: string) => resolveVideoAssetPrompt({ prompt: '[素材引用]\n@' + tag + '；' }, catalog, scene, 'canvas')
        expect(resolve(name).meta.videoAssetBindings?.[0].id).toBe(id)
        expect(resolve(version).meta.videoAssetBindings?.[0].id).toBe(state.assetId)
      }
    })

  it('lists local deleted media only in the project browser and rejects foreign paths', () => {
    const { library, assetId } = addManualAsset(empty, { category: 'prop', name: '剑' }, [], '')
    const selected = { projectId: 'p', url: firstUrl }
    const doc = { library: { ...library, assets: library.assets.map(a => ({ ...a, archived: true, userDeleted: true as const })) },
      generation: { [assetId]: { selected, history: [selected, { ...selected, url: nextUrl }, { ...selected, url: 'oxlyc-local://asset/q/a.png' }] } } }
    expect(dramaVideoAssetDirectory(doc, 'p')).toEqual([])
    const media = retainedMedia('p', removedDramaAssets(doc, 'p'))
    expect(media.map(row => row.renderUrl)).toEqual([firstUrl, nextUrl])
    expect(media.every(row => !row.dramaAsset)).toBe(true)
  })

  it.each([['character', 'Elena Ross'], ['scene', '旧车站'], ['prop', '铜钥匙']] as const)(
    'offers a manual %s without a script in both @ and smart link after importing a picture', (category, name) => {
      const { library, assetId } = addManualAsset(empty, { category, name }, [], '')
      const before = dramaVideoAssetDirectory({ library }, 'p')
      expect(references(before)).toEqual([])
      const selected = { projectId: 'p', url: firstUrl }
      const cards = dramaVideoAssetDirectory({ library, generation: { [assetId]: { selected, history: [selected] } } }, 'p')
      const sceneLooks = sceneCharacterLooks(cards, 'canvas', '1-1')
      const picker = buildMentionCandidates({ target, nodes: [], edges: [], libraryAssets: references(cards),
        query: name, currentLabel: () => '', sceneLooks })
      expect(picker.map(row => [row.label, row.url])).toEqual([[name, firstUrl]])
      const shot = { ...target, prompt: '@' + name }
      const [intent] = manualReferenceIntents(shot, [shot], [], magic(cards, shot), sceneLooks, 'p')
      expect(manualLinkCandidate(intent)).toMatchObject({ url: firstUrl, approvedBaseCardId: assetId, node: { meta: { assetType: category } } })
    })

  it('keeps unassigned looks in the picker unless the role has a look assigned to this scene', () => {
    const query = 'Elena Ross'
    const basic = addManualAsset({ ...empty, scenes: [{ id: '1-2', name: '舞会', fragments: [] }] },
      { category: 'character', name: query + '（常服）' }, [], '')
    const dress = addManualAsset(basic.library, { category: 'character', name: query + '（礼服）' }, ['1-2'], '')
    const cards = dramaVideoAssetDirectory({ library: dress.library, generation: {
      [basic.assetId]: { selected: { projectId: 'p', url: firstUrl } },
      [dress.assetId]: { selected: { projectId: 'p', url: nextUrl } },
    } }, 'p')
    const shot = { ...target, prompt: '@' + query }
    const check = (scene: string, urls: string[]) => {
      const sceneLooks = sceneCharacterLooks(cards, 'canvas', scene)
      const picker = buildMentionCandidates({ target, nodes: [], edges: [], libraryAssets: references(cards),
        query, currentLabel: () => '', sceneLooks })
      expect(picker.map(row => row.url)).toEqual(urls)
      const [intent] = manualReferenceIntents(shot, [shot], [], magic(cards, shot), sceneLooks, 'p')
      // The smart-link button is the explicit way to switch looks. Keep the current scene first.
      expect(intent.candidates.map(row => row.url)).toEqual(scene === '1-2' ? [nextUrl, firstUrl] : [firstUrl, nextUrl])
      expect(offersReferenceChoice(intent)).toBe(true)
      expect(manualLinkCandidate(intent)).toBeUndefined()
    }
    check('1-1', [firstUrl, nextUrl])
    check('1-2', [nextUrl])
    const explicit = { ...target, prompt: '@Elena Ross（常服）' }
    const [chosen] = manualReferenceIntents(explicit, [explicit], [], magic(cards, explicit),
      sceneCharacterLooks(cards, 'canvas', '1-2'), 'p')
    expect(manualLinkCandidate(chosen)?.url).toBe(firstUrl)
  })

  it('only publishes image-bearing versions owned by this project, keeping distinct names for a shared file', () => {
    const neighbor = { ...old, id: 'another', sourceAssetId: undefined, name: '道具' }
    const assets = dramaReferenceAssets('p', [original, old, neighbor, { ...current, imageUrl: 'oxlyc-local://asset/q/next.png' }])
    const raw: AssetRef = { id: 'file', kind: 'image', name: 'first.png', renderUrl: firstUrl, source: 'project', origin: { source: 'project', projectId: 'p', relativePath: 'first.png' } }
    const dated = { ...raw, createdAt: '2026-10-20T02:00:00.000Z', updatedAt: '2026-11-11T08:00:00.000Z' }
    const names = withDramaVideoReferences([dated], assets)
    expect(names.map(asset => asset.name)).toEqual(['林岚-1', '道具'])
    expect(names.every(asset => asset.createdAt === dated.createdAt && asset.updatedAt === dated.updatedAt)).toBe(true)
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
