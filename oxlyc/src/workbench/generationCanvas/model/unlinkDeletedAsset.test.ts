import { describe, expect, it } from 'vitest'
import { buildDramaCardReference } from '../../../../electron/shared/drama/cardReference'
import { encodeMention } from '../../assets/promptMentions'
import type { GenerationCanvasNode, GenerationCanvasSnapshot } from './generationCanvasTypes'
import { unlinkDeletedAsset } from './unlinkDeletedAsset'

const base = 'oxlyc-local://asset/p/'
const current = base + '.oxlyc/drama-media/cast.png'
const older = base + 'scene/old.png'
const shared = base + 'scene/shared.png'
const alias = current + '?v=2'
const target = { projectId: 'p', canvasId: 'here', assetId: 'mecha', sourceNodeId: 'home', urls: [current] }
const file = { projectId: 'p', canvasId: 'here', urls: [current], fileDeleted: true }
const result = (url: string, id = 'r1') => ({ id, url, type: 'image' as const, createdAt: 1 })
const image = (id: string, url: string): GenerationCanvasNode => ({ id, title: '巨型机甲', kind: 'image',
  position: { x: 0, y: 0 }, categoryId: 'cast', result: result(url), status: 'success' })
const home = image('home', current)
const shot: GenerationCanvasNode = { id: 'shot', title: '分镜', kind: 'video', categoryId: 'shots', position: { x: 10, y: 10 } }
const binding = { id: 'mecha', imageUrl: current, name: home.title, tag: '机甲', canvasId: 'here', nodeId: 'home' }
const magic = { name: '机甲', url: current, ordinal: 0, addedName: true, canvasId: 'here', nodeId: 'home' }
const card = buildDramaCardReference('p', 'mecha', '巨型机甲')
const chip = encodeMention(current)
function graph(video: GenerationCanvasNode, ...inputs: GenerationCanvasNode[]): GenerationCanvasSnapshot {
  return { nodes: [video, ...inputs], groups: [], edges: inputs.map((item, order) =>
    ({ id: 'e' + order, source: item.id, target: video.id, order })) }
}

describe('unlink one library card across a project', () => {
  it('keeps the category node for its caller and removes all live links without reintroducing an @name', () => {
    const before = graph({ ...shot,
      prompt: '[素材引用]\n' + chip + ' 巨型机甲，格挡；\n@机甲 穿过废墟；\n' + encodeMention(older) + ' 旧形态；\n[镜头运动]\n@机甲 缓慢转身。',
      references: [current, 'home', 'home:r1', shared],
      meta: { videoAssetBindings: [binding, { ...binding, imageUrl: older, referencePolicy: 'follow' }],
        magicReferenceBindings: [magic], magicReferencePendingChoices: [{ name: '机甲', mediaKind: 'image' }],
        referenceImageUrls: [alias, older, shared], orderedReferenceImages: [shared, older, current],
        firstFrameRef: 'home', lastFrameUrl: shared, referenceImages: [current, older] },
    }, home, image('independent', shared))
    const saved = structuredClone(before)
    const after = unlinkDeletedAsset(before, target)
    expect(before).toEqual(saved)
    expect(after.nodes[1]).toBe(home)
    expect(after.edges).toEqual([before.edges[1]])
    expect(after.nodes[0].references).toEqual([shared])
    expect(after.nodes[0].meta).toEqual({ videoAssetBindings: [], magicReferenceBindings: [], magicReferencePendingChoices: [],
      referenceImageUrls: [shared], orderedReferenceImages: [shared], referenceImages: [], lastFrameUrl: shared })
    expect(after.nodes[0].prompt).toContain('巨型机甲，格挡')
    expect(after.nodes[0].prompt).toContain('旧形态')
    expect(after.nodes[0].prompt?.split('[镜头运动]')[0]).not.toContain('@')
    expect(after.nodes[0].prompt).toContain('[镜头运动]\n@机甲 缓慢转身。')
    expect(unlinkDeletedAsset(after, target)).toBe(after)
  })

  it('resolves old logical and physical chips in sibling scenes without deleting lookalike IDs or foreign cards', () => {
    const otherCard = encodeMention(buildDramaCardReference('p', 'mecha2', '巨型机甲'))
    const foreign = encodeMention(buildDramaCardReference('q', 'mecha', '巨型机甲'))
    const previous = buildDramaCardReference('p', 'mecha:image:' + encodeURIComponent('.oxlyc/drama-media/cast.png'), '机甲初稿')
    const video = { ...shot, prompt: [encodeMention(card), '@[asset:' + previous + ']', otherCard, foreign,
      encodeMention(older), '逃离现场'].join(' '),
      meta: { videoAssetBindings: [{ id: 'mecha', referencePolicy: 'follow', imageUrl: older, canvasId: 'here', nodeId: 'home' }] } }
    const before = graph(video, image('home', shared))
    const after = unlinkDeletedAsset(before, { ...target, canvasId: 'second', sourceNodeId: undefined })
    expect(after.edges).toBe(before.edges)
    expect(after.nodes[0].prompt).toContain(otherCard + ' ' + foreign)
    expect(after.nodes[0].prompt).toContain('逃离现场')
    expect(after.nodes[0].prompt).not.toContain('oxlyc-card://')
    expect(after.nodes[0].prompt).not.toContain(encodeMention(card))
    expect(after.nodes[0].prompt).not.toContain(encodeMention(older))
  })

  it('preserves a different asset using the same file and renumbers only the surviving magic binding', () => {
    const other = { ...binding, id: 'other', nodeId: 'copy' }
    const second = { ...magic, ordinal: 1, nodeId: 'copy' }
    const video = { ...shot, prompt: chip + ' 机甲，前景；' + chip + ' 机甲，后景；',
      meta: { videoAssetBindings: [binding, other], referenceImageUrls: [current], magicReferenceBindings: [magic, second] } }
    const before = graph(video, home, image('copy', current))
    const after = unlinkDeletedAsset(before, target)
    expect(after.nodes[0].prompt).toContain(chip + ' 机甲，后景')
    expect(after.nodes[0].prompt?.split(chip)).toHaveLength(2)
    expect(after.nodes[0].meta).toEqual({ videoAssetBindings: [other], referenceImageUrls: [current],
      magicReferenceBindings: [{ ...second, ordinal: 0 }] })
    expect(after.edges).toEqual([before.edges[1]])
    expect(unlinkDeletedAsset(after, target)).toBe(after)
  })

  it('retains pinned versions, alternative nodes and independently chosen old files on the same card', () => {
    const prior = 'mecha:image:' + encodeURIComponent('scene/old.png')
    const other = { ...image('other', older), meta: { dramaAssetId: 'mecha', dramaImageVersionId: prior } }
    const pinned = { ...binding, nodeId: 'other', imageUrl: older, referencePolicy: 'pinned' }
    const priorChip = encodeMention(buildDramaCardReference('p', prior, '旧机甲'))
    const video = { ...shot, prompt: [chip, encodeMention(older), priorChip].join(' '),
      meta: { videoAssetBindings: [binding, pinned, { id: prior, imageUrl: older }], referenceImageUrls: [current, older] } }
    const before = graph(video, home, other)
    const after = unlinkDeletedAsset(before, target)
    expect(after.nodes[0].meta).toEqual({ videoAssetBindings: [pinned, { id: prior, imageUrl: older }], referenceImageUrls: [older] })
    expect(after.nodes[0].prompt?.trim()).toBe(encodeMention(older) + ' ' + priorChip)
    expect(after.nodes[2]).toBe(other)
    expect(after.edges).toEqual([before.edges[1]])
    expect(unlinkDeletedAsset(after, target)).toBe(after)
  })

  it('releases only the old node pointer when a different file was explicitly pinned on that node', () => {
    const pinned = { ...binding, imageUrl: older, referencePolicy: 'pinned' }
    const video = { ...shot, prompt: encodeMention(older), references: ['home:old:1'],
      meta: { videoAssetBindings: [pinned], magicReferenceBindings: [{ ...magic, url: older, referencePolicy: 'pinned' }] } }
    const after = unlinkDeletedAsset(graph(video, { ...home, history: [result(older, 'old:1')] }), target)
    expect(after.nodes[0].prompt).toBe(video.prompt)
    expect(after.nodes[0].references).toEqual([older])
    expect(after.nodes[0].meta).toEqual({ videoAssetBindings: [
      { id: 'mecha', name: '巨型机甲', tag: '机甲', imageUrl: older, referencePolicy: 'pinned' },
    ], magicReferenceBindings: [] })
    expect(after.edges).toHaveLength(0)
  })

  it('does not touch a same-name independent owner, including a file shared by two library cards', () => {
    const before = graph({ ...shot, prompt: chip + ' 机甲；', meta: { referenceImageUrls: [current],
      videoAssetBindings: [{ ...binding, id: 'other', nodeId: 'copy' }] } }, image('copy', current))
    expect(unlinkDeletedAsset(before, target)).toBe(before)
  })

  it('keeps an independent upload and pasted chip without a card binding or edge, including in a sibling scene', () => {
    const manual = { ...shot, prompt: chip + ' 机甲；', references: [current], meta: { referenceImageUrls: [current] } }
    const before = graph(manual)
    expect(unlinkDeletedAsset(before, target)).toBe(before)
    expect(unlinkDeletedAsset(before, { ...target, canvasId: 'other', sourceNodeId: undefined })).toBe(before)
    const mixed = graph({ ...manual, prompt: chip + ' 机甲；' + chip + ' 另用；',
      meta: { ...manual.meta, magicReferenceBindings: [magic], videoAssetBindings: [binding] } }, home)
    const after = unlinkDeletedAsset(mixed, target)
    expect(after.nodes[0].prompt?.split(chip)).toHaveLength(2)
    expect(after.nodes[0].prompt).toContain(chip + ' 另用')
    expect(after.nodes[0].meta?.referenceImageUrls).toEqual([current])
    expect(after.nodes[0].references).toEqual([current])
  })

  it('cleans uploaded slots in a legacy imported shot identified only by the old card ID', () => {
    const before = graph({ ...shot, prompt: chip + ' 机甲；', references: [current, shared],
      meta: { videoAssetBindings: [{ id: 'mecha', name: '机甲' }], referenceImageUrls: [current, shared] } })
    const after = unlinkDeletedAsset(before, { ...target, sourceNodeId: undefined, canvasId: 'another' })
    expect(after.nodes[0].prompt?.trim()).toBe('机甲；')
    expect(after.nodes[0].references).toEqual([shared])
    expect(after.nodes[0].meta).toEqual({ videoAssetBindings: [], referenceImageUrls: [shared] })
  })

  it('uses a missing source ID to release a legacy link, pending choice and group input', () => {
    const before = graph({ ...shot, prompt: chip + ' 机甲。', meta: { magicReferenceBindings: [magic],
      magicReferencePendingChoices: [{ name: '机甲', url: current, nodeId: 'home' }] } })
    before.edges.push({ id: 'e', source: 'home', target: shot.id })
    before.groups.push({ id: 'g', name: 'group', categoryId: 'shots', nodeIds: [shot.id],
      createdAt: 1, updatedAt: 1, inputLinks: [{ sourceNodeId: 'home' }, { sourceNodeId: 'other' }] })
    const after = unlinkDeletedAsset(before, { ...target, assetId: undefined, urls: [] })
    expect(after.edges).toEqual([])
    expect(after.nodes[0].prompt?.trim()).toBe('机甲。')
    expect(after.nodes[0].meta).toEqual({ magicReferenceBindings: [], magicReferencePendingChoices: [] })
    expect(after.groups[0].inputLinks).toEqual([{ sourceNodeId: 'other' }])
  })
})

describe('unlink a confirmed file deletion', () => {
  it('drops old logical references only to the specified deleted final while keeping manually fixed alternatives', () => {
    const other = encodeMention(buildDramaCardReference('p', 'other', '别人的图'))
    const previous = encodeMention(buildDramaCardReference('p', 'mecha:image:old', '旧机甲'))
    const legacy = { id: 'mecha', name: '机甲', tag: '机甲' }
    const pinned = { ...legacy, id: 'mecha:image:old', imageUrl: older, referencePolicy: 'pinned' }
    const video = { ...shot, prompt: [encodeMention(card), other, previous].join(' '), meta: { videoAssetBindings: [legacy, pinned] } }
    const before = graph(video)
    expect(unlinkDeletedAsset(before, file)).toBe(before)
    const after = unlinkDeletedAsset(before, { ...file, deletedFinalIds: ['mecha'] })
    expect(after.nodes[0].meta?.videoAssetBindings).toEqual([pinned])
    expect(after.nodes[0].prompt).toBe('巨型机甲 ' + other + ' ' + previous)
  })
  it('clears matching outputs, history, saved uploads and wires, without substituting the next picture or deleting nodes', () => {
    const old = result(older, 'r2')
    const original = { ...home, history: [result(current), old], meta: { dramaCategoryImage: current, dramaImageVersionId: 'current' } }
    const other = image('copy', shared)
    const video = { ...shot, prompt: chip + ' 机甲；' + encodeMention(older) + ' 旧款；',
      references: [alias, older, 'home', 'home:r1', 'home:r2'], meta: { referenceImageUrls: [current, older],
        firstFrameUrl: current, lastFrameUrl: older, magicReferenceBindings: [magic], videoAssetBindings: [binding],
        archetypeInput: { reference_image_urls: [alias, older], seed: 123 }, upstreamResultUrls: [current, shared] } }
    const before = graph(video, original, other)
    const after = unlinkDeletedAsset(before, file)
    expect(after.nodes).toHaveLength(3)
    expect(after.nodes[1].result).toBeUndefined()
    expect(after.nodes[1].status).toBe('idle')
    expect(after.nodes[1].history).toEqual([old])
    expect(after.nodes[1].meta?.dramaCategoryImage).toBeUndefined()
    expect(after.nodes[1].meta?.dramaImageVersionId).toBeUndefined()
    expect(after.nodes[2]).toBe(other)
    expect(after.nodes[0].references).toEqual([older, 'home:r2'])
    expect(after.nodes[0].meta).toEqual({ referenceImageUrls: [older], lastFrameUrl: older,
      videoAssetBindings: [], magicReferenceBindings: [], archetypeInput: { reference_image_urls: [older], seed: 123 },
      upstreamResultUrls: [shared] })
    expect(after.nodes[0].prompt).not.toContain(chip)
    expect(after.nodes[0].prompt).toContain(encodeMention(older))
    expect(after.edges).toEqual([before.edges[1]])
    expect(unlinkDeletedAsset(after, file)).toBe(after)
  })

  it('keeps a different current file, its edge, ongoing task, provenance and independent paths', () => {
    const own = result(older, 'r2')
    const another = { ...home, result: { ...own, thumbnailUrl: current }, history: [own, result(alias)], meta: { dramaImageVersionId: 'older' },
      status: 'running' as const, runs: [{ id: 'run', status: 'running' as const, startedAt: 0, updatedAt: 1, raw: { url: current } }] }
    const foreign = current.replace('/p/', '/q/')
    const before = graph({ ...shot, references: ['home:r1', 'home:r2', 'home', foreign, shared] }, another)
    const after = unlinkDeletedAsset(before, { ...file, urls: [current, foreign] })
    expect(after.nodes[1].result).toEqual(own)
    expect(after.nodes[1].meta?.dramaImageVersionId).toBe('older')
    expect(after.nodes[1].history).toEqual([own])
    expect(after.nodes[1].status).toBe('running')
    expect(after.nodes[1].runs).toBe(another.runs)
    expect(after.nodes[0].references).toEqual(['home:r2', 'home', foreign, shared])
    expect(after.edges).toBe(before.edges)
  })

  it('is an identity no-op when deleting an unrelated file', () => {
    const before = graph({ ...shot, references: [shared], prompt: encodeMention(older) }, image('other', older))
    expect(unlinkDeletedAsset(before, file)).toBe(before)
  })

  it('cleans a direct file reference in a stored rich text mention without removing its caption', () => {
    const mention = { type: 'assetMention', attrs: { url: current, referenceCaption: '巨型机甲' } }
    const manual = { type: 'assetMention', attrs: { url: shared } }
    const before = graph({ ...shot, contentJson: { type: 'doc', content: [{ type: 'paragraph', content: [mention, manual] }] } })
    expect(unlinkDeletedAsset(before, file).nodes[0].contentJson?.content).toEqual([
      { type: 'paragraph', content: [{ type: 'text', text: '巨型机甲' }, manual] },
    ])
  })
})
