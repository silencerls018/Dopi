import { expect, it } from 'vitest'
import { syncDramaCardReferences } from './followCardReferences'
import { resolveVideoCardSubmission } from './videoCardSubmission'
import { matchTemplateCard } from './templateReference'

const image = (file: string) => 'oxlyc-local://asset/p/.oxlyc/drama-media/' + file + '.png'
const chip = (url: string) => '@[asset:' + encodeURIComponent(url) + ']'
const card = (id: string, name: string, ...aliases: string[]) => ({
  id, name, aliases, category: 'scene' as const, canvasIds: ['a'], imageUrl: image(id), finalImageUrl: image(id),
})
const space = card('space', '宇宙深处', '宇宙深处（星舰残骸）')
const moon = card('moon', '崩裂的卫星')
const template = (id: string, title: string) => ({
  id, title, kind: 'image', categoryId: 'scene', status: 'idle', meta: { assetId: 'draft-' + id, groupKey: 'board:scene:组' },
})
const first = template('s', space.aliases[0]), second = template('m', moon.name)
const bind = (node: typeof first) => ({
  name: node.title, tag: node.title, id: node.meta.assetId, canvasId: 'a', nodeId: node.id,
})
const chosen = { id: 'mech', name: '机甲', tag: '机甲', imageUrl: image('picked'), referencePolicy: 'pinned' }
const draft = {
  id: 'v', title: 'v', kind: 'video',
  prompt: '[素材引用]\r\n@宇宙深处 宇宙深处（星舰残骸），战场尾声；\r\n@崩裂的卫星 崩裂的卫星，裂缝扩张；\r\n' +
    chip(chosen.imageUrl) + ' 机甲；\r\n固定文字：\r\n@崩裂的卫星 崩裂的卫星。',
  meta: { videoAssetBindings: [bind(first), bind(second), chosen] },
}

it.each([space.name, space.aliases[0]])('repairs imported @%s once, including submission before the editor synchronizes', label => {
  const shot = { ...draft, prompt: draft.prompt.replace('@宇宙深处 ', '@' + label + ' ') }
  const graph = { nodes: [shot, first, second], edges: [] }
  const cards = [space, moon]
  const repaired = syncDramaCardReferences('p', 'a', graph, cards)
  const prompt = shot.prompt.replace('@' + label, chip(space.imageUrl)).replace('@' + moon.name, chip(moon.imageUrl))
  expect(repaired.nodes[0].prompt).toBe(prompt)
  expect(repaired.nodes[0].meta).toEqual({ videoAssetBindings: [
    { id: space.id, tag: label, name: space.name, imageUrl: space.imageUrl, referencePolicy: 'follow' },
    { id: moon.id, tag: moon.name, name: moon.name, imageUrl: moon.imageUrl, referencePolicy: 'follow' },
    chosen,
  ] })
  expect(repaired.nodes[1]).toBe(first)
  expect(repaired.nodes[2]).toBe(second)
  expect(syncDramaCardReferences('p', 'a', repaired, cards)).toBe(repaired)
  const submitted = resolveVideoCardSubmission('p', shot.prompt, cards, true, {
    ...graph, canvasId: 'a', targetId: shot.id, videoAssetBindings: shot.meta.videoAssetBindings,
  })
  expect(submitted.prompt).toBe(prompt)
  expect(submitted.media.map(row => row.url)).toEqual([space.imageUrl, moon.imageUrl, chosen.imageUrl])
  const next = { ...space, imageUrl: image('revised'), finalImageUrl: image('revised') }
  expect(syncDramaCardReferences('p', 'a', repaired, [next, moon]).nodes[0].prompt)
    .toBe(prompt.replace(chip(space.imageUrl), chip(next.imageUrl)))
})

it('waits for this project’s unique approved card and never claims a normal or busy canvas node', () => {
  const match = (cards: (typeof space)[]) => matchTemplateCard(first, cards, 'p', 'a')
  expect(match([space, { ...space, id: 'elsewhere', canvasIds: ['b'] }])).toBe(space)
  expect(match([{ ...space, canvasIds: ['b'] }])).toBeUndefined()
  expect(match([space, { ...space, id: 'also-here', imageUrl: image('other'), finalImageUrl: image('other') }])).toBeUndefined()
  expect(match([{ ...space, finalImageUrl: image('stale') }])).toBeUndefined()
  expect(matchTemplateCard(first, [space], 'another', 'a')).toBeUndefined()
  expect(matchTemplateCard(first, [{ ...space, category: 'prop' }], 'p', 'a')).toBeUndefined()
  for (const node of [
    { ...first, meta: { assetId: first.meta.assetId } }, { ...first, result: { type: 'image', url: image('own') } },
    { ...first, locked: true }, ...['running', 'recoverable', 'queued'].map(status => ({ ...first, status })),
  ]) expect(matchTemplateCard(node, [space], 'p', 'a')).toBeUndefined()
})

it('only lets a manual link bypass a failed empty template for one approved image in scope', () => {
  const timedOut = { ...first, status: 'recoverable', runs: [{ status: 'recoverable' }] }
  const match = (node: typeof first, cards = [space]) => matchTemplateCard(node, cards, 'p', 'a', 'manualLink')
  expect(match(timedOut)).toBe(space)
  for (const node of [
    { ...timedOut, locked: true }, { ...timedOut, history: [{ url: image('previous') }] },
    { ...timedOut, status: 'queued' }, { ...timedOut, status: 'running' },
    { ...timedOut, runs: [{ status: 'running' }] }, { ...timedOut, runs: [{ status: 'queued' }] },
    { ...timedOut, meta: { ...timedOut.meta, referencePolicy: 'pinned' } },
  ]) expect(match(node)).toBeUndefined()
  expect(match(timedOut, [space, { ...space, id: 'other' }])).toBeUndefined()
  expect(match(timedOut, [{ ...space, canvasIds: ['b'] }])).toBeUndefined()
  expect(match(timedOut, [{ ...space, finalImageUrl: '' }])).toBeUndefined()
  const graph = { nodes: [draft, timedOut], edges: [] }
  expect(syncDramaCardReferences('p', 'a', graph, [space])).toBe(graph)
})

it('never recreates a removed, already replaced, wired or explicitly fixed reference', () => {
  for (const shot of [
    { ...draft, prompt: draft.prompt.replace('@宇宙深处', chip(image('replacement'))) },
    { ...draft, meta: { ...draft.meta, magicReferencePendingChoices: [{ name: space.name, mediaKind: 'image' }] } },
    ...[{ imageUrl: image('file') }, { referencePolicy: 'pinned' }, { imageVersionId: 'old' }, { canvasId: 'other' }]
      .map(extra => ({ ...draft, meta: { videoAssetBindings: [{ ...bind(first), ...extra }] } })),
  ]) {
    const graph = { nodes: [shot, first], edges: [] }
    expect(syncDramaCardReferences('p', 'a', graph, [space])).toBe(graph)
  }
  const graph = { nodes: [draft, first], edges: [{ source: first.id, target: draft.id }] }
  expect(syncDramaCardReferences('p', 'a', graph, [space])).toBe(graph)
})
