import { expect, it } from 'vitest'
import { resolveFollowedCardMedia, syncDramaCardReferences } from './followCardReferences'
import { sceneAnchorLocations, videoReferenceListRanges } from './sceneAnchorReference'

const id = 'room',
  name = '宴会厅洗手间',
  canvasId = 'scene'
const path = (key: string) => '.oxlyc/drama-media/' + key + '.png'
const file = (key: string) => 'oxlyc-local://asset/p/' + path(key)
const old = file('old'),
  final = file('final'),
  actor = file('actor'),
  chip = (url: string) => '@[asset:' + encodeURIComponent(url) + ']'
const card = { id, name, category: 'scene' as const, imageUrl: final, finalImageUrl: final, aliases: [] }
const source = {
  id: 'source',
  kind: 'asset',
  title: name,
  meta: {
    assetType: 'scene',
    assetId: id,
    dramaAssetId: id,
    dramaDisplayName: name,
    dramaImageVersionId: id + ':image:' + encodeURIComponent(path('old')),
  },
  result: { id: 'drama-video:' + id, type: 'image', url: old, createdAt: 0 },
}
const magic = { name, addedName: true, url: old, ordinal: 0, nodeId: source.id, canvasId }
const basic = { id, name, tag: name, nodeId: source.id, canvasId, imageUrl: old }
const anchor = (subject: string) =>
  '[参考图锚定]\n' + subject + '　场景总图。仅供空间与光照参考。\n' + chip(actor) + 'Valeria Vance　人物定妆图。'
const video = {
  id: 'shot',
  kind: 'video',
  title: '1-2',
  prompt: anchor(chip(old) + name),
  meta: { magicReferenceBindings: [magic], referenceImageUrls: [actor, old] },
}
const edge = { source: source.id, target: video.id, order: 4, mode: 'reference' }

it('reads separate anchor and asset sections; locates the authored scene chip regardless of its displayed number', () => {
  const prompt = '[素材引用]\r\n@宾客；\r\n' + anchor(chip(old) + name) + '\n[剧情]\n@宴会厅洗手间　场景总图'
  const ranges = videoReferenceListRanges(prompt)
  expect(ranges).toHaveLength(2)
  expect(ranges[0].end).toBeLessThan(ranges[1].start)
  const entries = [...sceneAnchorLocations(prompt).entries()]
  expect(entries).toHaveLength(1)
  expect(entries[0][0]).toBe(prompt.indexOf(chip(old)))
  expect(entries[0][1]).toMatchObject({ url: old, name })
  for (const [first, second] of [['素材引用：', '参考图锚定：'], ['参考图锚定：', '素材引用：']]) {
    const source = first + '\n@场景　场景总图。\n' + second + '\n@人物；'
    const [firstSection, secondSection] = videoReferenceListRanges(source)
    expect(firstSection.end).toBe(source.indexOf(second))
    expect(secondSection.start).toBeGreaterThan(firstSection.end)
  }
})

it('recovers a historical fifth edge with just synthetic library source + magic occurrence; keeps other inputs in order', () => {
  const graph = { nodes: [source, video], edges: [edge] }
  const result = syncDramaCardReferences('p', canvasId, graph, [card])
  expect(result.nodes.find((n) => n.id === video.id)).toMatchObject({
    prompt: anchor(chip(final) + name),
    meta: {
      referenceImageUrls: [actor, final],
      videoAssetBindings: [{ id, referencePolicy: 'follow', imageUrl: final }],
      magicReferenceBindings: [{ referencePolicy: 'follow', url: final }],
    },
  })
  expect(result.edges[0]).toMatchObject({ target: video.id, order: 4 })
  expect(result.nodes.find((n) => n.id === result.edges[0].source)).toMatchObject({
    result: { url: final },
    meta: { dramaFollowCardId: id },
  })
  expect(resolveFollowedCardMedia('p', canvasId, graph, [card], video.id).replacements.get(old)).toBe(final)
  expect(syncDramaCardReferences('p', canvasId, result, [card])).toBe(result)
})

it('recognizes the base scene declaration before auto-linking, then follows subsequent finals after reload', () => {
  const bare = { ...video, prompt: anchor('@' + name), meta: {} }
  const before = { nodes: [source, bare], edges: [] }
  const first = syncDramaCardReferences('p', canvasId, before, [card])
  expect(first.nodes[1]).toMatchObject({
    prompt: anchor(chip(final) + ' ' + name),
    meta: { videoAssetBindings: [{ id, imageUrl: final, referencePolicy: 'follow' }] },
  })
  const green = file('green')
  const after = syncDramaCardReferences('p', canvasId, first, [{ ...card, imageUrl: green, finalImageUrl: green }])
  expect(after.nodes[1]).toMatchObject({ prompt: anchor(chip(green) + ' ' + name) })
})

it('repairs the older reference-list format when the base binding points to the connected scene source', () => {
  const prompt = '[素材引用]\n' + chip(old) + ' ' + name + '，夜内，灯光较暗；'
  const shot = { ...video, prompt, meta: { ...video.meta, videoAssetBindings: [basic] } }
  const graph = { nodes: [source, shot], edges: [edge] }
  expect(syncDramaCardReferences('p', canvasId, graph, [card]).nodes[1]).toMatchObject({
    prompt: prompt.replace(chip(old), chip(final)),
    meta: { referenceImageUrls: [actor, final], videoAssetBindings: [{ id, referencePolicy: 'follow' }] },
  })
})

it('keeps a user correction and a deliberately removed mention disconnected while dropping their stale legacy entry', () => {
  for (const prompt of [anchor(chip(final) + name), '[素材引用]\n' + name + '，夜内，已移除图。']) {
    const shot = {
      ...video,
      prompt,
      meta: { videoAssetBindings: [basic], magicReferenceBindings: [magic], referenceImageUrls: [final] },
    }
    const repaired = syncDramaCardReferences('p', canvasId, { nodes: [shot, source], edges: [] }, [card])
    expect(repaired.nodes[0]).toMatchObject({
      prompt,
      meta: { magicReferenceBindings: [], videoAssetBindings: [], referenceImageUrls: [final] },
    })
    expect(repaired.edges).toEqual([])
  }
})

it('requires verifiable scene provenance and honors manual files, fixed history, rejected references, and frame slots', () => {
  for (const graph of [
    { nodes: [{ ...source, meta: { ...source.meta, source: 'workspace-file' } }, video], edges: [edge] },
    { nodes: [{ ...source, result: { ...source.result, id: 'uploaded-file' } }, video], edges: [edge] },
    { nodes: [{ ...source, meta: { ...source.meta, referencePolicy: 'pinned' } }, video], edges: [edge] },
    {
      nodes: [
        source,
        { ...video, meta: { ...video.meta, magicReferenceBindings: [{ ...magic, referencePolicy: 'pinned' }] } },
      ],
      edges: [edge],
    },
    {
      nodes: [
        source,
        { ...video, meta: { ...video.meta, videoAssetBindings: [{ id: source.meta.dramaImageVersionId }] } },
      ],
      edges: [edge],
    },
    {
      nodes: [
        source,
        {
          ...video,
          meta: { ...video.meta, videoAssetBindings: [{ ...basic, id: source.meta.dramaImageVersionId }] },
        },
      ],
      edges: [edge],
    },
    {
      nodes: [
        source,
        { ...video, meta: { ...video.meta, magicReferencePendingChoices: [{ name, mediaKind: 'image' }] } },
      ],
      edges: [edge],
    },
    { nodes: [source, video], edges: [{ ...edge, mode: 'first_frame' }] },
    { nodes: [source, video], edges: [] },
    {
      nodes: [
        source,
        {
          ...video,
          prompt: anchor(chip(file('uploaded')) + name),
          meta: { referenceImageUrls: [file('uploaded')] },
        },
      ],
      edges: [],
    },
  ]) {
    expect(syncDramaCardReferences('p', canvasId, graph, [card])).toBe(graph)
  }
  const sharedFile = { ...card, id: 'other-room', name: '另一场景', imageUrl: old, finalImageUrl: old }
  const ambiguousGraph = { nodes: [source, video], edges: [edge] }
  expect(syncDramaCardReferences('p', canvasId, ambiguousGraph, [card, sharedFile])).toBe(ambiguousGraph)
})
