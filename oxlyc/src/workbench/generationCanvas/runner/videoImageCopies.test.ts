import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import * as desktop from '../../../desktop/bridge'
import { buildDramaCardReference } from '../../../../electron/shared/drama/cardReference'
import { encodeMention } from '../../assets/promptMentions'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { buildCatalogTaskRequest, resolveCatalogTaskRequest } from './catalogTaskActions'

const origin = { projectId: 'p', canvasId: 'a', sceneName: '01', nodeTitle: '视频' }
const file = (name: string) => 'oxlyc-local://asset/p/' + name
const [panel, card, third, voice, diagram] = ['panel.png', 'card.png', 'other.png', 'voice.mp3', 'plan.png'].map(file)
const projectCard = { id: 'c', name: '星舰', imageUrl: card, category: 'scene' as const, aliases: [], sceneIds: [], canvasIds: [] }
const meta = { modelVendor: 'sixhome', modelKey: 'sixhome', archetype: { id: 'sixhome-video', modeId: 'reference', variantId: 'seedance-2.0-standard' } }
const video = (prompt: string, extra: Record<string, unknown> = {}): GenerationCanvasNode => ({
  id: 'shot', title: '视频', kind: 'video', position: { x: 0, y: 0 }, prompt, meta: { ...meta, ...extra },
})
const compare = vi.fn(async (_projectId: string, urls: readonly string[]) => [[card, panel].filter(url => urls.includes(url))])
const options = { origin, listCatalogVendors: async () => { throw new Error('offline') } }
beforeEach(() => {
  vi.spyOn(desktop, 'getDesktopBridge').mockReturnValue({ assets: { identicalProjectImages: compare } } as unknown as ReturnType<typeof desktop.getDesktopBridge>)
})
afterEach(() => { vi.restoreAllMocks(); compare.mockClear() })

it('merges after card resolution with panel order, preserving every occurrence, audio slot and original draft', async () => {
  const reference = encodeMention(buildDramaCardReference('p', projectCard.id, projectCard.name))
  const prompt = ['[素材引用]', reference, encodeMention(third), encodeMention(panel), reference, encodeMention(voice)].join('\n')
  const node = video(prompt, { referenceImages: [card] })
  const references = { orderedReferenceImages: [panel, third], referenceImages: [third, panel], firstFrameUrl: panel }
  const input = { ...options, references, videoCards: [projectCard], blockingCanvasNodes: [node], canvasEdges: [], otherCanvases: [] }
  const draft = structuredClone({ node, references })
  const { request } = await resolveCatalogTaskRequest(node, input)
  expect(compare).toHaveBeenCalledWith('p', [panel, third, card])
  expect(request.prompt).toBe('[素材引用]\n@图1\n@图2\n@图1\n@图1\n@音频1')
  expect(request.extras).toMatchObject({ referenceImages: [panel, third], referenceImageUrls: [panel, third],
    archetypeInput: { reference_image_urls: [panel, third], reference_audio_urls: [voice] } })
  expect({ node, references }).toEqual(draft)
  expect(buildCatalogTaskRequest(node, input).request.extras?.referenceImages).toHaveLength(3)
})

it('frees a slot before the model limit and never folds the spatial drawing into its lookalike', async () => {
  const urls = [panel, card, ...Array.from({ length: 28 }, (_, i) => file(i + '.png'))]
  const node = video('[素材引用]\n' + [card, diagram].map(encodeMention).join('\n'), { referenceImageUrls: urls })
  const input = { ...options, blockingDiagramUrls: [diagram] }
  expect(() => buildCatalogTaskRequest(node, input)).toThrow('参考槽已满')
  const { request } = await resolveCatalogTaskRequest(node, input)
  expect(compare.mock.calls[0][1]).not.toContain(diagram)
  expect(request.prompt).toContain('[素材引用]\n@图1\n\n【人物站位参考图｜严禁入镜】\n@图30 这是人物站位参考图。')
  expect(request.extras?.referenceImages).toEqual([panel, ...urls.slice(2), diagram])
})

it('validates director labels by their original file and maps their final numbers together', async () => {
  const node = video('[素材引用]\n@布景\n' + encodeMention(card) + ' 废墟', { directorReferenceBindings: [
    { tag: '@布景', assetId: 'set', url: panel }, { tag: '@废墟', assetId: 'ruins', url: card },
  ] })
  const input = { ...options, references: { referenceImages: [panel, card] } }
  const { request } = await resolveCatalogTaskRequest(node, input)
  expect(request.prompt).toBe('[素材引用]\n@图1\n@图1 废墟')
  expect(request.extras?.referenceImages).toEqual([panel])
  await expect(resolveCatalogTaskRequest({ ...node, prompt: node.prompt + '\n@布景' }, input)).rejects.toThrow('恰好出现一次')
})

it.each(['@图3', '@image3', '＠图片３'])('keeps the original numbering when the author typed %s', async text => {
  const node = video(text, { referenceImageUrls: [panel, card, third] })
  const { request } = await resolveCatalogTaskRequest(node, options)
  expect(request.prompt).toBe(text)
  expect(request.extras?.referenceImages).toEqual([panel, card, third])
  expect(compare).not.toHaveBeenCalled()
})

it('keeps both paths when file identity cannot be verified', async () => {
  compare.mockRejectedValueOnce(new Error('unavailable'))
  const node = video('[素材引用]\n' + [panel, card].map(encodeMention).join('\n'))
  const { request } = await resolveCatalogTaskRequest(node, options)
  expect(request.prompt).toBe('[素材引用]\n@图1\n@图2')
  expect(request.extras?.referenceImages).toEqual([panel, card])
})

it('allows an edge copy to share the panel slot without pulling unrelated hidden edges into the request', async () => {
  const node = video('远景 ' + encodeMention(card) + '，再看 ' + encodeMention(panel))
  const references = { referenceImages: [card, third], orderedReferenceImages: [panel] }
  const { request } = await resolveCatalogTaskRequest(node, { ...options, references })
  expect(request.extras?.referenceImages).toEqual([panel])
  expect(request.prompt).toBe('远景 @图1，再看 @图1')
})

it('preserves separate frame positions even when a previous mode left a stale image list', async () => {
  const node = video('镜头过渡', { modelKey: 'bytedance/seedance-2', modelVendor: 'kie', vendor: 'kie',
    archetype: { id: 'seedance-2', modeId: 'firstlast' }, referenceImageUrls: [panel, card], firstFrameUrl: panel, lastFrameUrl: card })
  const { request } = await resolveCatalogTaskRequest(node, options)
  expect(request.extras?.archetypeInput).toMatchObject({ first_frame_url: panel, last_frame_url: card })
  expect(compare).not.toHaveBeenCalled()
})
