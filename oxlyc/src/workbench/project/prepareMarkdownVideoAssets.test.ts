import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { getDesktopBridge } from '../../desktop/bridge'
import { linkedMarkdownNodePatch, deriveLinkedMarkdownPromptNodes, syncLinkedMarkdownPromptTargets } from '../generationCanvas/model/linkedMarkdownPrompts'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { createDefaultWorkbenchProjectPayload } from './projectRecordSchema'
import { hydrateProjectCanvases, releaseProjectCanvases, createProjectCanvas } from './projectCanvasStore'
import { captureMarkdownSource, prepareMarkdownVideoAssets } from './prepareMarkdownVideoAssets'
import type { DramaVideoAsset } from '../../../electron/shared/drama/videoAssetDirectory'
import { buildDramaCardReference } from '../../../electron/shared/drama/cardReference'
import { encodeMention } from '../assets/promptMentions'

const waiting = (id: string, name: string) => '[素材引用]\n' + encodeMention(buildDramaCardReference('test', id, name))

vi.mock('../../desktop/bridge', () => ({ getDesktopBridge: vi.fn() }))
const directory = vi.fn<() => Promise<DramaVideoAsset[]>>()
const cards = ['03', '04'].map((n): DramaVideoAsset => ({
  id: n, name: '林夏·' + n, category: 'character', aliases: ['林夏'], sceneIds: ['1-' + Number(n)], canvasIds: [],
}))
function source(first = '@林夏', last = '@林夏') {
  const markdown = ['# 第1集', '## SCENE 03', '### 节点 16', '~~~text', '[素材引用]', first, '~~~',
    '## SC04', '### 节点 17', '~~~text', '[素材引用]', last, '~~~'].join('\n')
  const store = useGenerationCanvasStore.getState()
  const md = store.addNode({ kind: 'text', title: '演出.md', ...linkedMarkdownNodePatch({}, markdown) })
  return md.id
}
beforeEach(() => {
  vi.mocked(getDesktopBridge).mockReturnValue({ dramaAssets: { videoAssetDirectory: directory } } as unknown as NonNullable<ReturnType<typeof getDesktopBridge>>)
  directory.mockResolvedValue(cards)
  useGenerationCanvasStore.getState().restoreSnapshot(hydrateProjectCanvases('test', createDefaultWorkbenchProjectPayload()))
})
afterEach(() => { releaseProjectCanvases(); vi.clearAllMocks() })

async function create(id: string) {
  const origin = captureMarkdownSource(id)
  const preparedVideos = await prepareMarkdownVideoAssets(origin, origin.assertCurrent(), { kind: 'video' })
  origin.assertCurrent()
  return deriveLinkedMarkdownPromptNodes(useGenerationCanvasStore.getState(), id, { kind: 'video', preparedVideos })
}

it('uses enclosing episode and scene headings for each video, and refreshes through the original asset ID', async () => {
  const md = source()
  const result = await create(md)
  expect(result.created).toBe(2)
  const videos = () => useGenerationCanvasStore.getState().nodes.filter(n => n.kind === 'video')
  expect(videos().map(n => n.prompt)).toEqual(cards.map(card => waiting(card.id, card.name)))
  expect(videos().map(n => n.meta?.videoAssetBindings)).toMatchObject([[{ id: '03' }], [{ id: '04' }]])
  directory.mockResolvedValue([{ ...cards[0], name: '林夏（已改名）', aliases: [] }, cards[1]])
  const origin = captureMarkdownSource(md)
  const prepared = await prepareMarkdownVideoAssets(origin, origin.assertCurrent(), { refresh: true })
  syncLinkedMarkdownPromptTargets(useGenerationCanvasStore.getState(), md, prepared)
  expect(videos()[0].prompt).toBe(waiting('03', '林夏（已改名）'))
  expect(videos()[0].meta?.markdownLastSyncedPrompt).toBe(videos()[0].prompt)
})
it('creates both drafts with pending references and binds the missing media on refresh', async () => {
  directory.mockResolvedValue([])
  const store = useGenerationCanvasStore.getState()
  function addMedia(kind: 'image' | 'audio', name: string) {
    const node = store.addNode({ kind, title: name, categoryId: 'shots' })
    const ext = kind === 'image' ? 'png' : 'wav'
    store.updateNode(node.id, { result: { id: node.id, type: kind, url: `oxlyc-local://asset/test/${node.id}.${ext}`, createdAt: 1 } })
    return node.id
  }
  const photo = addMedia('image', '诗扬')
  const lines = ['@诗扬 诗扬参考音@诗扬音色；', '@独白音色；\n@走廊 走廊。']
  const md = source(lines[0], lines[1])
  expect((await create(md)).created).toBe(2)
  const videos = () => useGenerationCanvasStore.getState().nodes.filter(n => n.kind === 'video')
  const prompts = lines.map(text => '[素材引用]\n' + text)
  const imageMention = (id: string) => encodeMention('oxlyc-local://asset/test/' + id + '.png')
  const first = prompts[0].replace('@诗扬', imageMention(photo))
  expect(videos().map(n => n.prompt)).toEqual([first, prompts[1]])
  expect(videos()[0].meta?.videoAssetBindings).toMatchObject([{ nodeId: photo, name: '诗扬' }])
  expect(videos()[1].meta?.videoAssetBindings ?? []).toEqual([])

  const voice = addMedia('audio', '诗扬音色')
  const narrator = addMedia('audio', '独白音色')
  const location = addMedia('image', '走廊')
  const origin = captureMarkdownSource(md)
  const prepared = await prepareMarkdownVideoAssets(origin, origin.assertCurrent(), { refresh: true })
  expect(syncLinkedMarkdownPromptTargets(useGenerationCanvasStore.getState(), md, prepared)).toBe(2)
  expect(videos().map(n => n.prompt)).toEqual([first, prompts[1].replace('@走廊', imageMention(location))])
  expect(videos().map(n => n.meta?.videoAssetBindings)).toMatchObject([
    [{ nodeId: photo }, { nodeId: voice }], [{ nodeId: narrator }, { nodeId: location }],
  ])
})
it('creates an ambiguous group without choosing an asset, alongside a group with a unique match', async () => {
  directory.mockResolvedValue([...cards, { ...cards[1], id: 'other', name: '林夏（雨衣）' }])
  expect((await create(source())).created).toBe(2)
  const [unique, ambiguous] = useGenerationCanvasStore.getState().nodes.filter(n => n.kind === 'video')
  expect(unique.prompt).toBe(waiting('03', '林夏·03'))
  expect(unique.meta?.videoAssetBindings).toMatchObject([{ id: '03' }])
  expect(ambiguous.prompt).toBe('[素材引用]\n@林夏')
  expect(ambiguous.meta?.videoAssetBindings ?? []).toEqual([])
})
it('refreshes a sibling shot without restoring a deleted reference in the first shot', async () => {
  directory.mockResolvedValue([])
  const md = source()
  await create(md)
  const [first, second] = useGenerationCanvasStore.getState().nodes.filter(n => n.kind === 'video')
  useGenerationCanvasStore.getState().updateNode(first.id, { meta: { ...first.meta,
    magicReferencePendingChoices: [{ name: '林夏', mediaKind: 'image' }] } })
  directory.mockResolvedValue(cards)
  const origin = captureMarkdownSource(md)
  const prepared = await prepareMarkdownVideoAssets(origin, origin.assertCurrent(), { refresh: true })
  expect(prepared.get(first.id)).toMatchObject({ prompt: '[素材引用]\n@林夏', meta: { videoAssetBindings: [] } })
  expect(prepared.get(second.id)?.prompt).toBe(waiting('04', '林夏·04'))
})
it.each(['empty', 'unavailable'])('creates all drafts when the project reference directory is %s', async (state) => {
  if (state === 'empty') directory.mockResolvedValue([])
  else directory.mockRejectedValue(new Error('项目资产目录暂时不可用'))
  const md = source('@诗扬 诗扬参考音@诗扬音色', '@走廊')
  expect((await create(md)).created).toBe(2)
  const videos = useGenerationCanvasStore.getState().nodes.filter(n => n.kind === 'video')
  expect(videos.map(n => n.prompt)).toEqual(['[素材引用]\n@诗扬 诗扬参考音@诗扬音色', '[素材引用]\n@走廊'])
  expect(videos.map(n => n.meta?.videoAssetBindings ?? [])).toEqual([[], []])
})
it('abandons an outstanding lookup after leaving the source canvas', async () => {
  let finish!: (items: DramaVideoAsset[]) => void
  directory.mockReturnValue(new Promise(resolve => { finish = resolve }))
  const pending = create(source())
  createProjectCanvas('1-2')
  finish(cards)
  await expect(pending).rejects.toThrow(/画布|项目|场次/)
  expect(useGenerationCanvasStore.getState().nodes).toEqual([])
})
