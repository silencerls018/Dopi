import { afterEach, describe, expect, it } from 'vitest'
import { dramaVideoAssetDirectory, type DramaVideoAsset } from '../../../electron/shared/drama/videoAssetDirectory'
import { canvasNodeToAssetRefs } from '../assets/assetTypes'
import { findAssetCanvasLocation } from '../assets/locateAssetOnCanvas'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { useProjectCanvasStore, releaseProjectCanvases, serializeProjectCanvases } from '../project/projectCanvasStore'
import { workbenchProjectPayloadSchema, type ProjectGenerationCanvasEntry } from '../project/projectRecordSchema'
import { placeCategoryCards, syncClassifiedDramaAssets } from './classifiedDramaAssets'
import { importDramaMasterTable } from './model'

const image = 'oxlyc-local://asset/p/.oxlyc/drama-media/mecha.png'
const other = 'oxlyc-local://asset/p/1-1/other.png'
const card: DramaVideoAsset = { id: 'mecha', name: '巨型机甲', aliases: [], category: 'character', fromBreakdown: true,
  sceneIds: [], canvasIds: ['a'], imageUrl: image, finalImageUrl: image }
function canvas(nodes: GenerationCanvasNode[] = [], id = 'a'): ProjectGenerationCanvasEntry {
  return { id, name: '1-1', createdAt: 1, updatedAt: 1, snapshot: { nodes, edges: [], groups: [] } }
}
const prop: GenerationCanvasNode = { id: 'old', title: card.name, categoryId: 'cast', kind: 'image', status: 'idle',
  meta: { assetId: 'old-role', groupKey: 'board:character:1' }, position: { x: 40, y: 80 } }
const ready = (url: string): GenerationCanvasNode => ({ ...prop, status: 'success', result: { id: 'r', createdAt: 1, type: 'image', url } })
const shot: GenerationCanvasNode = { ...ready(image), categoryId: 'shots', id: 'copy' }
const copies = new Map([[other, image]])
const place = (entry: ProjectGenerationCanvasEntry, cards = [card]) => placeCategoryCards(entry, cards, 'p', new Map())
afterEach(() => { releaseProjectCanvases() })

describe('published breakdown category ownership', () => {
  it('creates one template per published asset, preserving the original prompt and the node on approval', () => {
    const library = importDramaMasterTable({ meta: { title: '星舰' }, roles: [], rows: [], scene_index: [],
      assets: { 人物资产: [['巨型机甲', '', '金属']], 场景资产: [['宇宙深处', '', '星云']], 道具资产: [['蓝色火种', '', '火星']] } })
    const empty = canvas()
    expect(place(empty, dramaVideoAssetDirectory({ library }, 'p'))).toBe(empty)
    const cards = dramaVideoAssetDirectory({ library, appliedAnalysisTasks: ['split'] }, 'p')
    expect(dramaVideoAssetDirectory({ library, importedBreakdown: true }, 'p')).toEqual(cards)
    const prompts = new Map(cards.map(row => [row.id, '描述' + row.name]))
    const placed = placeCategoryCards(empty, cards, 'p', new Map(), prompts)
    expect(new Set(placed.snapshot.nodes.map(node => node.categoryId))).toEqual(new Set(['cast', 'scene', 'prop']))
    expect(placed.snapshot.nodes).toHaveLength(cards.length)
    expect(placed.snapshot.nodes.every(node => node.prompt === '描述' + node.title && !node.result)).toBe(true)
    const approved = { ...cards[0], finalImageUrl: image, imageUrl: image }
    const after = place(placed, [approved])
    expect(after.snapshot.nodes).toHaveLength(cards.length)
    expect(after.snapshot.nodes[0]).toMatchObject({ id: placed.snapshot.nodes[0].id, result: { url: image } })
    expect(place(after, [approved])).toBe(after)
  })

  it('fills just the unpinned imported slot, even when an old video names the empty template', () => {
    const video: GenerationCanvasNode = { ...prop, id: 'v', kind: 'video', categoryId: 'shots',
      meta: { videoAssetBindings: [{ id: 'old-role', nodeId: prop.id, canvasId: 'a' }] } }
    const after = place(canvas([shot, video, prop]))
    expect(after.snapshot.nodes).toHaveLength(3)
    expect(after.snapshot.nodes[2]).toMatchObject({ id: prop.id, position: prop.position, result: { url: image } })
    expect(after.dramaCategoryLinks).toEqual([{ assetId: card.id, nodeId: prop.id }])
    expect(after.snapshot.nodes[0]).toBe(shot)
    expect(after.snapshot.nodes[1]).toBe(video)
    expect(place(after)).toBe(after)
  })

  it('uses the library title on a filled imported slot and keeps the old caption as an alias', () => {
    const title = '宇宙深处（星舰残骸）'
    const slot = { ...prop, title, categoryId: 'scene' }
    const scene = { ...card, category: 'scene' as const, name: '宇宙深处', aliases: [title] }
    const after = place(canvas([slot]), [scene])
    expect(after.snapshot.nodes).toMatchObject([{ id: slot.id, title: scene.name, meta: { referenceAliases: [title] } }])
  })

  it('reuses the verified category original for location, leaves different files separate and respects deletion', () => {
    const original = ready(other)
    const before = canvas([shot, original])
    const placed = placeCategoryCards(before, [card], 'p', copies)
    expect(placed.snapshot.nodes).toEqual([shot, original])
    expect(placed.dramaCategoryLinks?.[0].nodeId).toBe(original.id)
    const refs = before.snapshot.nodes.flatMap(canvasNodeToAssetRefs)
    expect(findAssetCanvasLocation(refs[0], refs, [before], 'a', copies)?.nodeId).toBe(original.id)
    expect(findAssetCanvasLocation(refs[0], refs, [before], 'a')?.nodeId).toBe(shot.id)
    const deleted = { ...placed, snapshot: { ...placed.snapshot, nodes: [shot] } }
    expect(place(deleted)).toBe(deleted)
    const different = place(before)
    expect(different.snapshot.nodes[1]).toBe(original)
    expect(different.snapshot.nodes[2]).toMatchObject({ categoryId: 'cast', result: { url: image } })
  })

  it('does not claim an identically named and imaged node owned by another card, even through a stale link', () => {
    const row = { ...ready(image), meta: { assetId: card.id, dramaAssetId: 'different' } }
    const before = canvas([row])
    const stale = { ...before, dramaCategoryLinks: [{ assetId: card.id, nodeId: row.id }] }
    for (const entry of [before, stale]) {
      const after = place(entry)
      expect(after.snapshot.nodes).toHaveLength(2)
      expect(after.snapshot.nodes[0]).toBe(row)
      expect(after.dramaCategoryLinks).toEqual([{ assetId: card.id, nodeId: after.snapshot.nodes[1].id }])
      expect(place(after)).toBe(after)
    }
    const second = { ...card, id: 'different' }
    const legacy = { ...ready(image), meta: { assetId: second.id } }
    const both = place(canvas([legacy]), [card, second])
    expect(both.snapshot.nodes).toHaveLength(2)
    expect(both.dramaCategoryLinks?.find(row => row.assetId === second.id)?.nodeId).toBe(legacy.id)
  })

  it('preserves ordinary, locked, busy, pinned and ambiguous slots and does not adopt historical versions', () => {
    const empty = canvas()
    expect(place(empty, [{ ...card, sourceAssetId: 'past' }])).toBe(empty)
    expect(place(empty, [{ ...card, finalImageUrl: 'oxlyc-local://asset/foreign/x.png' }])).toBe(empty)
    for (const node of [{ ...prop, meta: {} }, { ...prop, locked: true }, { ...prop, status: 'running' as const },
      { ...prop, meta: { ...prop.meta, referencePolicy: 'pinned' } }]) {
      expect(place(canvas([node])).snapshot.nodes[0]).toBe(node)
    }
    const second = { ...card, id: 'second', finalImageUrl: other }
    const result = place(canvas([prop]), [card, second])
    expect(result.snapshot.nodes[0]).toBe(prop)
    expect(result.snapshot.nodes.slice(1).map(node => node.result?.url)).toEqual([image, other])
  })

  it('updates a managed final in place with history but preserves one already used as an explicit wire', () => {
    const base = place(canvas())
    const changed = [{ ...card, imageUrl: other, finalImageUrl: other }]
    const after = place(base, changed)
    expect(after.snapshot.nodes).toHaveLength(1)
    expect(after.snapshot.nodes[0].history?.map(row => row.url)).toEqual([other, image])
    base.snapshot.edges.push({ id: 'link', source: base.snapshot.nodes[0].id, target: 'v' })
    const protectedResult = place(base, changed)
    expect(protectedResult.snapshot.nodes.map(node => node.result?.url)).toEqual([image, other])
    expect(protectedResult.dramaCategoryLinks?.[0].nodeId).toBe(protectedResult.snapshot.nodes[1].id)
  })

  it('locates an exact file on another canvas first and persists its home without switching the user', async () => {
    const first = canvas([shot, ready(other)])
    const second = canvas([ready(image)], 'b')
    useProjectCanvasStore.setState({ projectId: 'p', activeCanvasId: first.id, canvases: [first, second] })
    useGenerationCanvasStore.getState().restoreSnapshot(first.snapshot)
    useGenerationCanvasStore.setState({ isReady: true })
    await syncClassifiedDramaAssets('p', [card], () => true)
    expect(useProjectCanvasStore.getState().canvases[1]).toBe(second)
    await syncClassifiedDramaAssets('p', [card], () => false)
    const payload = workbenchProjectPayloadSchema.parse({ generationCanvas: first.snapshot, ...serializeProjectCanvases() })
    expect(payload.activeGenerationCanvasId).toBe('a')
    expect(payload.generationCanvases?.[0].snapshot.nodes).toHaveLength(2)
    expect(payload.generationCanvases?.[1].dramaCategoryLinks).toEqual([{ assetId: card.id, nodeId: 'old' }])
  })
})
