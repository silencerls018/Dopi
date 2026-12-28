import { beforeEach, expect, it } from 'vitest'
import type { DramaVideoAsset } from '../../../../electron/shared/drama/videoAssetDirectory'
import { encodeMention } from '../../assets/promptMentions'
import { dramaReferenceAssets } from '../../assets/useDramaVideoReferences'
import { useProjectCanvasStore } from '../../project/projectCanvasStore'
import { sceneCharacterLooks } from '../../project/videoAssetCatalog'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { magicBindings } from '../model/magicReferenceBindings'
import { resolveGenerationReferences } from '../runner/generationReferenceResolver'
import { buildCatalogTaskRequest } from '../runner/catalogTaskActions'
import { useCanvasComposerPreference } from '../store/canvasComposerPreference'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { applyMagicReferences } from './applyMagicReferences'
import { reconcileCanvasMagicReferences } from './automaticMagicReferences'
import { buildProjectReferenceCandidates } from './magicReferenceLinks'
import { manualReferenceIntents } from './manualMagicReferences'
import { manualLinkCandidate, offersReferenceChoice } from './manualReferenceReport'
import { verifiedReferenceIntent } from './referenceFileChoices'
import { isolatedImageUpload, retiredImageSlot } from './videoImageRelink'
import { referenceSourceLookup } from './magicReferenceSources'

const graph = useGenerationCanvasStore.getState
const url = (file: string) => 'oxlyc-local://asset/project/' + file + '.png'
const basket = url('basket'), milk = url('milk'), old = url('old'), extra = url('extra')
const card = (id: string, name: string, imageUrl: string, scene = '6'): DramaVideoAsset => ({
  id, name, category: 'prop', imageUrl, finalImageUrl: imageUrl, sceneIds: [scene], aliases: [], canvasIds: [],
})
const cards: DramaVideoAsset[] = [
  card('milk', '奶瓶', milk),
  { ...card('milk:image:old', '奶瓶-1', old), sourceAssetId: 'milk', imageVersionId: 'milk:image:old', finalImageUrl: undefined },
  { ...card('basket', '藤篮4', basket), aliases: ['藤篮'] },
  { ...card('later', '藤篮7', url('other'), '7'), aliases: ['藤篮'] },
]
const looks = sceneCharacterLooks(cards, 'here', '1-6')
const image = (id: string, title: string, file: string, owner?: string): GenerationCanvasNode => ({
  id, kind: 'image', title, position: { x: 0, y: 0 }, result: { id, type: 'image', url: file, createdAt: 0 },
  ...(owner && { meta: { dramaAssetId: owner, dramaDisplayName: title } }),
})
const board = (id: string, name: string, nodes: GenerationCanvasNode[]) =>
  ({ id, name, createdAt: 0, updatedAt: 0, snapshot: { nodes, edges: [], groups: [] } })
const canvases = [board('here', '1-6', []), board('away', '1-1', [
  image('one', '图片', url('raw-basket')), image('two', '图片', url('raw-milk')),
  image('old', '奶瓶', old, 'milk'), image('new', '奶瓶', milk, 'milk'),
])]
const previous = { name: '奶瓶-1', canvasId: 'away', nodeId: 'old', url: old, ordinal: 0, addedName: false, referencePolicy: 'pinned' }
function shot(prompt: string, meta: Record<string, unknown> = {}): GenerationCanvasNode {
  return { id: 'shot', title: '镜头', kind: 'video', position: { x: 0, y: 0 }, prompt: '[素材引用]\n' + prompt,
    meta: { modelVendor: 'libtv', modelKey: 'libtv-seedance-25', archetype: { id: 'libtv-seedance-25', modeId: 'multimodal' }, ...meta } }
}
function read(target: GenerationCanvasNode, local: GenerationCanvasNode[] = []) {
  const nodes = [target, ...local]
  const candidates = buildProjectReferenceCandidates({ projectId: 'project', activeCanvasId: 'here', canvases, currentNodes: nodes,
    targetNodeId: target.id, purpose: 'manualLink', projectAssets: cards.map(dramaAsset => ({
      id: dramaAsset.id, name: dramaAsset.name, url: dramaAsset.imageUrl!, kind: 'image', dramaAsset,
    })) })
  return manualReferenceIntents(target, nodes, [], candidates, looks, 'project', 'here', canvases)
}
const reset = (target: GenerationCanvasNode) => graph().restoreSnapshot({ nodes: [target], edges: [], groups: [] })
const sync = () => reconcileCanvasMagicReferences(dramaReferenceAssets('project', cards), true, true, looks)
beforeEach(() => {
  useProjectCanvasStore.setState({ projectId: 'project', activeCanvasId: 'here', canvases })
  useCanvasComposerPreference.getState().setAutomaticReferences(true)
})

it('does not offer another untitled image for a saved file, even from the active board', () => {
  const source = url('raw-basket')
  const [intent] = read(shot(encodeMention(source)), [image('local', '图片', url('local'))])
  expect(intent.candidates.map(row => row.url)).toEqual([source])
  expect(manualLinkCandidate(intent)?.url).toBe(source)
  expect(read(shot('@图片'))[0].candidates).toHaveLength(2)
})

it('keeps a matching copy, or offers just the labelled prop for this scene when the old chip is wrong', () => {
  const file = url('raw-basket')
  const [intent] = read(shot(encodeMention(file) + ' 藤篮 当前状态：在门口'))
  expect(intent.name).toBe('藤篮4')
  expect(intent.candidates.map(row => row.url)).toEqual([file, basket])
  const verified = verifiedReferenceIntent(intent, new Map([[basket, file]]))
  expect(offersReferenceChoice(verified)).toBe(false)
  expect(manualLinkCandidate(verified)?.url).toBe(file)
  const wrong = url('raw-milk')
  const [repair] = read(shot(encodeMention(wrong) + ' 藤篮 当前状态：在门口'))
  expect(repair.candidates.map(row => row.url)).toEqual([wrong, basket])
  expect(offersReferenceChoice(repair)).toBe(true)
  const oldLabel = shot(encodeMention(wrong) + ' 图片 藤篮 当前状态：在门口', {
    magicReferenceBindings: [{ ...previous, url: wrong, nodeId: 'two', addedName: true, name: '图片' }],
  })
  expect(read(oldLabel)[0].candidates.map(row => row.url)).toEqual([wrong, basket])
  expect(read({ ...oldLabel, meta: {} })[0].candidates.map(row => row.url)).toEqual([wrong])
  for (const text of [' 藤篮盖', ' 藤篮\n' + encodeMention(file) + ' 奶瓶']) {
    expect(read(shot(encodeMention(file) + text))[0].candidates.map(row => row.url)).toEqual([file])
  }
})

it('separates captions restored as the same generic name and never picks the last remaining untitled file', () => {
  const target = shot('@图片 藤篮 当前状态：在门口\n@图片 奶瓶 当前状态：打开')
  reset(target)
  useProjectCanvasStore.setState({ canvases: [canvases[0], board('away', '1-1', [image('unrelated', '图片', url('stranger'))])] })
  sync()
  expect(graph().nodes[0].prompt).toBe(target.prompt)
  useProjectCanvasStore.setState({ canvases })
  const intents = read(target)
  expect(intents.map(item => item.candidates.map(row => row.url))).toEqual([[basket], [milk]])
  expect(intents.every(offersReferenceChoice)).toBe(true)
  expect(applyMagicReferences(target.id, [intents[1]]).connected).toBe(1)
  expect(graph().nodes[0].prompt).toBe(target.prompt!.replace('@图片 奶瓶', encodeMention(milk) + ' 奶瓶'))
})

it('preserves upload order across repeated clicks when the new approved file is only in the library', () => {
  const raw = url('raw-milk')
  const target = shot(encodeMention(raw) + ' 藤篮 当前状态：空', { referenceImageUrls: [extra, raw, milk] })
  reset(target)
  const [item] = read(target)
  const choice = item.candidates.filter(row => row.url === basket)
  expect(applyMagicReferences(target.id, [{ ...item, candidates: choice }]).connected).toBe(1)
  const [again] = read(graph().nodes[0])
  expect(applyMagicReferences(target.id, [again]).already).toBe(1)
  sync()
  expect(graph().nodes[0].meta?.referenceImageUrls).toEqual([extra, basket, milk])
  expect(graph().edges).toHaveLength(0)
})

it('offers the new approved version for its own caption and replaces only that slot after a click', () => {
  const target = shot(encodeMention(old) + ' 奶瓶 当前状态：打开', {
    referenceImageUrls: [extra, old, basket], magicReferenceBindings: [previous],
  })
  reset(target)
  sync()
  expect(graph().nodes[0].meta?.referenceImageUrls).toEqual([extra, old, basket])
  const [intent] = read(graph().nodes[0])
  expect(intent.candidates.map(row => row.url)).toEqual([old, milk])
  expect(applyMagicReferences(target.id, [{ ...intent, candidates: intent.candidates.filter(row => row.url === milk) }]).connected).toBe(1)
  expect(graph().nodes[0].meta?.referenceImageUrls).toEqual([extra, milk, basket])
  expect(graph().nodes[0].prompt).toBe(target.prompt!.replace(encodeMention(old), encodeMention(milk)))
  expect(magicBindings(graph().nodes[0])[0].name).toBe('奶瓶')
  expect(read(graph().nodes[0])[0].candidates.map(row => row.url)).toEqual([milk])
  expect(read({ ...target, prompt: target.prompt!.replace('奶瓶 ', '奶瓶-1 ') })[0].candidates.map(row => row.url)).toEqual([old])
})

it.each([true, false])('reuses the retired slot when retyping @ and omits the old file from the request (automatic %s)', automatic => {
  const target = shot('@奶瓶 当前状态：打开', { referenceImageUrls: [extra, old, basket], magicReferenceBindings: [previous] })
  reset(target)
  if (automatic) sync()
  else expect(applyMagicReferences(target.id, [read(target)[0]]).failed).toBe(0)
  sync()
  const state = graph(), node = state.nodes[0]
  expect(node.meta?.referenceImageUrls).toEqual([extra, milk, basket])
  expect(magicBindings(node).map(item => item.url)).toEqual([milk])
  expect(node.prompt).toContain(encodeMention(milk))
  const { request } = buildCatalogTaskRequest(node, { references: resolveGenerationReferences(node, state) })
  expect(request.extras?.archetypeInput).toMatchObject({ libtv_images: [extra, milk, basket] })
  expect(JSON.stringify(request)).not.toContain(old)
  graph().undo()
  expect(graph().nodes[0].meta?.referenceImageUrls).toEqual([extra, old, basket])
})

it('preserves explicit versions, repeated mentions, manual uploads, frames, unrelated assets and hand wires', () => {
  const target = shot('@奶瓶', { referenceImageUrls: [old], magicReferenceBindings: [previous] })
  const [intent] = read(target)
  const source = image('manual', '手动', old)
  const nodes = [target, source]
  const sources = referenceSourceLookup('here', nodes, canvases)
  const check = (item: GenerationCanvasNode) => retiredImageSlot(item, intent, intent.candidates[0], magicBindings(item), sources, nodes, [])
  expect(check(target)).toBe(old)
  for (const override of [
    { firstFrameUrl: old }, { lastFrameRef: source.id }, { videoAssetBindings: [{ id: 'milk:image:old', imageUrl: old }] },
    { magicReferenceBindings: [] }, { magicReferenceBindings: [{ ...previous, nodeId: 'wrong' }] },
  ]) expect(check({ ...target, meta: { ...target.meta, ...override } })).toBeUndefined()
  expect(check({ ...target, references: [old] })).toBeUndefined()
  expect(check({ ...target, prompt: target.prompt + '\n@[asset:' + old + ']' })).toBeUndefined()
  expect(isolatedImageUpload(target, old, nodes, [{ id: 'edge', source: source.id, target: target.id }])).toBe(false)
})

it('only offers removal of an unbound extra version when the final is already referenced', () => {
  const target = shot(encodeMention(milk) + ' 奶瓶', { referenceImageUrls: [old, extra, milk] })
  const extras = (item: GenerationCanvasNode) => read(item).filter(row => row.extraVersion)
  expect(extras(target)).toMatchObject([{ url: old, extraVersion: { cardId: 'milk', index: 1 } }])
  expect(extras({ ...target, status: 'running' })).toEqual([])
  expect(extras({ ...target, prompt: target.prompt + '\n' + encodeMention(old) + ' 奶瓶-1' })).toEqual([])
  reset(target)
  sync()
  expect(graph().nodes[0].meta?.referenceImageUrls).toEqual([old, extra, milk])
})
