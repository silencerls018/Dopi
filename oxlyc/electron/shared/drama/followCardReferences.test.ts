import { expect, it } from 'vitest'
import { resolveFollowedCardMedia, syncDramaCardReferences } from './followCardReferences'
import { buildDramaCardReference } from './cardReference'

const image = (key: string) => 'oxlyc-local://asset/p/.oxlyc/drama-media/' + key + '.png'
const old = image('gone'),
  current = image('final'),
  other = image('user')
const chip = (url: string) => '@[asset:' + encodeURIComponent(url) + ']'
const card = {
  id: 'gala',
  name: 'Valeria Vance',
  category: 'character' as const,
  aliases: ['礼服维利亚'],
  imageUrl: current,
  finalImageUrl: current,
}
const bound = { id: card.id, name: card.name, tag: card.name }
const shot = {
  id: 'v',
  kind: 'video',
  title: '1-1',
  prompt: '[素材引用]\r\n' + chip(old) + ' Valeria；\r\n' + chip(other) + ' 手工图；',
  references: [other, old],
  meta: { videoAssetBindings: [bound], referenceImageUrls: [old, other], orderedReferenceImages: [other, old] },
}
const graph = { nodes: [shot], edges: [] }

it('keeps the same-file pin on its original occurrence when a plain name expands ahead of it', () => {
  const pinned = { url: current, ordinal: 0, nodeId: 'manual', canvasId: 'here', referencePolicy: 'pinned' }
  const video = {
    ...shot,
    prompt: '[素材引用]\n@Valeria；\n' + chip(current) + ' 手工图；',
    meta: { ...shot.meta, magicReferenceBindings: [pinned] },
  }
  const result = resolveFollowedCardMedia('p', 'here', { nodes: [video], edges: [] }, [card], 'v')
  expect(result.prompt).toBe('[素材引用]\n' + chip(current) + ' Valeria；\n' + chip(current) + ' 手工图；')
  expect(result.meta?.magicReferenceBindings).toEqual([{ ...pinned, ordinal: 1 }])
})

it('respects a file pin or replacement even when the node still retains an older base binding', () => {
  const logical = buildDramaCardReference('p', card.id, card.name)
  const replacement = { id: 'node:c:s', replacesCardId: card.id, imageUrl: old, referencePolicy: 'pinned' }
  for (const url of [logical, old]) {
    const prompt = '[素材引用]\n' + chip(url) + ' Valeria；'
    const selected = { ...shot, prompt, meta: { ...shot.meta, videoAssetBindings: [bound, replacement] } }
    const snapshot = { nodes: [selected], edges: [] }
    expect(syncDramaCardReferences('p', 'here', snapshot, [card])).toBe(snapshot)
    expect(resolveFollowedCardMedia('p', 'here', snapshot, [card], 'v').prompt).toBe(prompt)
  }
  const pinned = {
    ...shot,
    prompt: chip(logical),
    meta: { ...shot.meta, magicReferenceBindings: [{ url: logical, ordinal: 0, referencePolicy: 'pinned' }] },
  }
  const fixed = { nodes: [pinned], edges: [] }
  expect(syncDramaCardReferences('p', 'here', fixed, [card])).toBe(fixed)
  const otherCard = { ...card, id: 'other', name: 'Photo', imageUrl: old, finalImageUrl: old }
  expect(syncDramaCardReferences('p', 'here', graph, [card, otherCard])).toBe(graph)
})

it('keeps explicit local named choices and unfinished same-name sources available before expanding a base card', () => {
  const logical = buildDramaCardReference('p', card.id, card.name)
  for (const row of ['@Valeria；', chip(logical) + ' Valeria；']) {
    const video = { ...shot, prompt: '[素材引用]\n' + row }
    for (const source of [
      { id: 's', kind: 'image', title: 'Valeria' },
      { id: 's', kind: 'image', title: card.name, result: { type: 'image', url: other } },
    ]) {
      const snapshot = { nodes: [video, source], edges: [{ source: 's', target: video.id }] }
      expect(syncDramaCardReferences('p', 'here', snapshot, [card])).toBe(snapshot)
    }
    const snapshot = {
      nodes: [
        {
          ...video,
          meta: { ...video.meta, magicReferencePendingChoices: [{ name: 'Valeria', mediaKind: 'image' }] },
        },
      ],
      edges: [],
    }
    expect(syncDramaCardReferences('p', 'here', snapshot, [card])).toBe(snapshot)
  }
  const namedPin = {
    id: 'node:here:s',
    tag: 'Valeria',
    name: 'Stylist pick',
    canvasId: 'here',
    nodeId: 's',
    imageUrl: other,
    referencePolicy: 'pinned',
  }
  const video = {
    ...shot,
    prompt: '[素材引用]\n@Valeria；',
    meta: { ...shot.meta, videoAssetBindings: [bound, namedPin] },
  }
  const snapshot = { nodes: [video], edges: [] }
  expect(syncDramaCardReferences('p', 'here', snapshot, [card])).toBe(snapshot)
})

it('defers just the focused prompt and can reconcile it on blur', () => {
  const typing = { ...shot, id: 'editing', prompt: '[素材引用]\n@Valeria' }
  const snapshot = { nodes: [typing, shot], edges: [] }
  const interim = syncDramaCardReferences('p', 'here', snapshot, [card], typing.id)
  expect(interim.nodes[0]).toBe(typing)
  expect(interim.nodes[1].prompt).toContain(chip(current))
  expect(syncDramaCardReferences('p', 'here', interim, [card]).nodes[0].prompt).toContain(chip(current))
  expect(resolveFollowedCardMedia('p', 'here', snapshot, [card], typing.id).prompt).toContain(chip(current))
})

it('repairs an owned historical chip even after history was cleared, retains order and is idempotent on reload', () => {
  const changed = syncDramaCardReferences('p', 'here', graph, [card])
  expect(changed.nodes[0].prompt).toBe(shot.prompt.replace(chip(old), chip(current)))
  expect(changed.nodes[0].references).toEqual([other, current])
  expect(changed.nodes[0].meta.orderedReferenceImages).toEqual([other, current])
  expect(changed.nodes[0].meta.referenceImageUrls).toEqual([current, other])
  expect(syncDramaCardReferences('p', 'here', changed, [card])).toBe(changed)
  expect(resolveFollowedCardMedia('p', 'here', graph, [card], 'v').replacements.get(old)).toBe(current)
  expect(syncDramaCardReferences('p', 'here', graph, [{ ...card, imageUrl: other }])).toBe(graph)
})

it('only expands a uniquely bound short name in a reference entry and leaves a voice or dialogue alone', () => {
  const prompt = '[素材引用]\n@Valeria；\n参考音：@Valeria；\n固定文字：\n@Valeria；'
  const shots = { nodes: [{ ...shot, prompt }], edges: [] }
  expect(syncDramaCardReferences('p', 'here', shots, [card]).nodes[0].prompt).toBe(
    prompt.replace('@Valeria；', chip(current) + ' Valeria；'),
  )
  const duplicate = { ...card, id: 'second', name: 'Valeria Wong', imageUrl: other, finalImageUrl: other }
  expect(syncDramaCardReferences('p', 'here', shots, [card, duplicate])).toBe(shots)
})

it('preserves fixed versions and other uses of the same physical file', () => {
  for (const fixed of [
    { ...bound, imageUrl: old },
    { ...bound, id: card.id + ':image:old' },
    { ...bound, referencePolicy: 'pinned' },
  ]) {
    const shots = { nodes: [{ ...shot, meta: { ...shot.meta, videoAssetBindings: [fixed] } }], edges: [] }
    expect(syncDramaCardReferences('p', 'here', shots, [card])).toBe(shots)
  }
  for (const patch of [
    { prompt: shot.prompt + '\n固定文字：\n' + chip(old) },
    { meta: { ...shot.meta, firstFrameUrl: old } },
  ]) {
    const shots = { nodes: [{ ...shot, ...patch }], edges: [] }
    const changed = syncDramaCardReferences('p', 'here', shots, [card])
    expect(changed.nodes[0].prompt).toContain(chip(current) + ' Valeria；')
    expect(changed.nodes[0].references).toEqual(shot.references)
    expect(resolveFollowedCardMedia('p', 'here', shots, [card], 'v').replacements.size).toBe(0)
  }
  const wrongProject = {
    nodes: [{ ...shot, prompt: shot.prompt.replace(chip(old), chip(old.replace('/p/', '/other/'))) }],
    edges: [],
  }
  expect(syncDramaCardReferences('p', 'here', wrongProject, [card])).toBe(wrongProject)
})

it.each(['running', 'queued', 'recoverable'])(
  'projects the final image for a %s submission without mutating a busy editor',
  (status) => {
    const live = { nodes: [{ ...shot, status }], edges: [] }
    expect(syncDramaCardReferences('p', 'here', live, [card])).toBe(live)
    expect(resolveFollowedCardMedia('p', 'here', live, [card], 'v').prompt).toContain(chip(current))
  },
)

it('keeps a shared manual edge and materializes the new image only for the following occurrence', () => {
  const source = {
    id: 's',
    kind: 'asset',
    title: 'Valeria',
    meta: { dramaAssetId: card.id },
    result: { type: 'image', url: old },
  }
  const followed = {
    ...shot,
    meta: {
      videoAssetBindings: [{ ...bound, referencePolicy: 'follow', nodeId: 's', canvasId: 'here', imageUrl: old }],
      magicReferenceBindings: [
        { url: old, ordinal: 0, referencePolicy: 'follow', followCardId: card.id, nodeId: 's', canvasId: 'here' },
      ],
    },
  }
  const snapshot = {
    nodes: [source, followed, { id: 'user', kind: 'video', title: 'User' }],
    edges: [
      { source: 's', target: 'v', order: 2 },
      { source: 's', target: 'user', order: 1 },
    ],
  }
  const changed = syncDramaCardReferences('p', 'here', snapshot, [card])
  const dedicated = changed.nodes.find((node) => node.id === changed.edges[0].source)!
  expect(dedicated).toMatchObject({
    title: card.name,
    result: { url: current },
    meta: { dramaFollowCardId: card.id, referenceTag: '@' + card.name, referenceAliases: card.aliases },
  })
  expect(changed.nodes[0]).toBe(source)
  expect(changed.edges[1]).toBe(snapshot.edges[1])
  expect(changed.edges[0].order).toBe(2)
  expect(changed.nodes[1]).toMatchObject({
    meta: { magicReferenceBindings: [{ url: current, nodeId: dedicated.id }] },
  })
  expect(syncDramaCardReferences('p', 'here', changed, [card])).toBe(changed)
})
