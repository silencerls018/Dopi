import { afterEach, beforeEach, expect, it } from 'vitest'
import type { DramaVideoAsset } from '../../../../electron/shared/drama/videoAssetDirectory'
import { dramaReferenceAssets } from '../../assets/useDramaVideoReferences'
import { encodeMention } from '../../assets/promptMentions'
import { useProjectCanvasStore } from '../../project/projectCanvasStore'
import { sceneCharacterLooks } from '../../project/videoAssetCatalog'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { magicBindings } from '../model/magicReferenceBindings'
import { useCanvasComposerPreference } from '../store/canvasComposerPreference'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { applyMagicReferences } from './applyMagicReferences'
import { reconcileCanvasMagicReferences } from './automaticMagicReferences'
import { buildProjectReferenceCandidates } from './magicReferenceLinks'
import { manualReferenceIntents } from './manualMagicReferences'
import { manualLinkCandidate, offersReferenceChoice } from './manualReferenceReport'
import { verifiedReferenceIntent } from './referenceFileChoices'

const graph = useGenerationCanvasStore.getState
const role = '克莱尔·惠特莫尔'
function look(id: string, scene: string, outfit: string): DramaVideoAsset {
  const url = 'oxlyc-local://asset/proj/' + id + '.png'
  return { id, name: role + scene + '（' + outfit + '）', aliases: [role], roleNames: [role], sceneIds: [scene],
    category: 'character', imageUrl: url, finalImageUrl: url, canvasIds: [] }
}
const shirt = look('shirt', '2-1', '男士工装衬衫')
const dress = look('dress', '1-1', '黑色礼服')
const coat = look('coat', '3-1', '白色大衣')
const shot: GenerationCanvasNode = { id: 'shot', title: '镜头一', kind: 'video', position: { x: 0, y: 0 },
  prompt: '[素材引用]\n@' + role + '；', meta: { archetype: { id: 'libtv-seedance-25', modeId: 'multimodal' } } }
const canvas = { id: 'board', name: '2-1 · 车间重逢', createdAt: 1, updatedAt: 1, snapshot: { nodes: [shot], edges: [], groups: [] } }
const target = () => graph().nodes.find(row => row.id === shot.id)!

beforeEach(() => {
  useProjectCanvasStore.setState({ projectId: 'proj', activeCanvasId: canvas.id, canvases: [canvas] })
  graph().restoreSnapshot(canvas.snapshot)
  useCanvasComposerPreference.getState().setAutomaticReferences(true)
})
afterEach(() => { useCanvasComposerPreference.getState().setAutomaticReferences(false) })

function directory(cards: DramaVideoAsset[], name = canvas.name) {
  const files = dramaReferenceAssets('proj', cards)
  const scope = sceneCharacterLooks(cards, canvas.id, name)
  const auto = () => reconcileCanvasMagicReferences(files, true, true, scope)
  function read(mode: 'manual' | 'production' = 'manual') {
    const { nodes, edges } = graph()
    const candidates = buildProjectReferenceCandidates({
      projectId: 'proj', activeCanvasId: canvas.id, currentNodes: nodes, targetNodeId: shot.id, canvases: [canvas],
      purpose: 'manualLink', projectAssets: files.map(file => ({ id: file.id, name: file.name, kind: file.kind,
        url: file.renderUrl, dramaAsset: file.dramaAsset })),
    })
    return manualReferenceIntents(target(), nodes, edges, candidates, scope, 'proj', canvas.id, [canvas], mode)[0]
  }
  return { auto, read, scope }
}

it('自动只连本场定稿，点闪电可改选其他场，后续自动检查不会撤销手选', () => {
  const { auto, read } = directory([dress, shirt, coat])
  expect(read('production').candidates.map(row => row.url)).toEqual([shirt.imageUrl])
  const before = read()
  expect(before.candidates.map(row => row.url)).toEqual([shirt.imageUrl, dress.imageUrl, coat.imageUrl])
  expect(before.candidates[0].roleLook).toMatchObject({ current: true, recommended: true })
  auto()
  expect(magicBindings(target())).toMatchObject([{ url: shirt.imageUrl, referencePolicy: 'follow' }])
  const after = read()
  expect(after.candidates.map(row => row.url)).toEqual([shirt.imageUrl, dress.imageUrl, coat.imageUrl])
  expect(after.connectedKey).toBe(after.candidates[0].key)
  expect(offersReferenceChoice(after)).toBe(true)
  expect(applyMagicReferences(shot.id, [{ ...after, candidates: [after.candidates[1]] }]).connected).toBe(1)
  auto()
  auto()
  expect(graph().edges).toHaveLength(1)
  expect(magicBindings(target())).toMatchObject([{ url: dress.imageUrl, referencePolicy: 'pinned' }])
  const again = read()
  expect(again.candidates[0].url).toBe(shirt.imageUrl)
  expect(again.connectedKey).toBe(again.candidates.find(row => row.url === dress.imageUrl)?.key)
})

it('同场两套均定稿时不猜，明确造型全名时只连接要求的造型', () => {
  const evening = look('evening', '2-1', '晚装')
  const { auto, read } = directory([dress, shirt, evening])
  auto()
  expect(graph().edges).toEqual([])
  const options = read().candidates
  expect(options.map(item => item.url)).toEqual([shirt.imageUrl, evening.imageUrl, dress.imageUrl])
  expect(options.some(item => item.roleLook?.recommended)).toBe(false)
  graph().updateNode(shot.id, { prompt: '@' + evening.name })
  auto()
  expect(magicBindings(target())[0]?.url).toBe(evening.imageUrl)
})

it('多个场次共用一张定稿图时只列一次，未显式绑定画布也保留本场卡片身份', () => {
  const shared = { ...dress, imageUrl: shirt.imageUrl, finalImageUrl: shirt.finalImageUrl }
  for (const cards of [[shared, shirt], [shirt, shared]]) {
    const { read } = directory(cards)
    const option = read()
    expect(option.candidates).toHaveLength(1)
    expect(manualLinkCandidate(option)).toMatchObject({ approvedBaseCardId: shirt.id, roleLook: { recommended: true } })
  }
  const originals = directory([dress, shirt]).read()
  const copies = new Map([[shirt.imageUrl!, dress.imageUrl!]])
  expect(verifiedReferenceIntent(originals, copies).candidates.map(row => row.approvedBaseCardId)).toEqual([shirt.id])
  const outside = originals.candidates.find(row => row.approvedBaseCardId === dress.id)!
  const wired = { ...originals, connectedKey: outside.key, url: outside.url }
  expect(verifiedReferenceIntent(wired, copies).candidates.map(row => row.approvedBaseCardId)).toEqual([dress.id])
})

it('没有定稿、只有候选或临时图时原样保留角色名，本场定稿到达后再连', () => {
  for (const pending of [{ imageUrl: undefined }, { candidateOnly: true as const }, { videoProvisional: true as const }]) {
    const { auto, read } = directory([{ ...shirt, ...pending, finalImageUrl: undefined }, dress])
    auto()
    expect(graph().edges).toEqual([])
    expect(target().prompt).toBe(shot.prompt)
    expect(offersReferenceChoice(read())).toBe(true)
    expect(read().candidates.map(row => row.url)).toEqual([dress.imageUrl])
  }
  const { auto, read } = directory([shirt])
  expect(manualLinkCandidate(read())?.url).toBe(shirt.imageUrl)
  auto()
  expect(magicBindings(target())[0]?.url).toBe(shirt.imageUrl)
})

it('画布改名后仍使用明确绑定的场次，已有图片标签可按角色改选', () => {
  const current = { ...shirt, canvasIds: [canvas.id], sceneCanvases: { '2-1': canvas.id } }
  const { auto, read, scope } = directory([dress, current], '片头')
  expect(scope.scopedRoles?.get(role)).toEqual(new Set([shirt.id]))
  graph().updateNode(shot.id, { prompt: encodeMention(shirt.imageUrl!), meta: { ...shot.meta,
    videoAssetBindings: [{ id: shirt.id, name: shirt.name, tag: role, imageUrl: shirt.imageUrl, referencePolicy: 'follow' }] } })
  auto()
  expect(read().candidates.map(row => row.url)).toEqual([shirt.imageUrl, dress.imageUrl])
})
