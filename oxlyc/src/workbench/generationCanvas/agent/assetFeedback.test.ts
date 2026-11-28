import { afterEach, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { assetFeedbackMode } from '../../../../electron/shared/canvasAssetFeedback'
import { importDramaMasterTable } from '../../dramaAssets/model'
import type { LibraryDocument } from '../../dramaAssets/librarySession'
import { canvasAssetFeedback } from './assetFeedback'
import { assetFeedbackSource } from './assetFeedbackSource'

const node = { id: 'v3', title: '妮刻娅-3', kind: 'asset' as const, position: { x: 0, y: 0 },
  result: { id: 'file', type: 'image' as const, url: 'oxlyc-local://asset/p/export/Nycea-3.png', createdAt: 1 } }
afterEach(() => vi.unstubAllGlobals())

it('distinguishes a subjective reaction, source analysis and an explicit render', () => {
  expect(assetFeedbackMode('妮刻娅太丑了，而且我要得是真人电影', true)).toBe('directions')
  expect(assetFeedbackMode('我这个提示词是什么风格、什么时代？', true)).toBe('inspect')
  expect(assetFeedbackMode('只改提示词，先别出图', true)).toBe('prompt')
  expect(assetFeedbackMode('太丑了，直接重新生成一张', true)).toBeUndefined()
  expect(assetFeedbackMode('确认出图', true, true)).toBeUndefined()
  const other = { ...node, id: 'v2', title: '妮刻娅-2' }
  expect(canvasAssetFeedback('妮刻娅太丑了', [node, other], [], 'canvas')?.target).toBeUndefined()
  expect(canvasAssetFeedback('妮刻娅太丑了', [node, other], ['v3'], 'canvas')?.target?.id).toBe('v3')
  const question = { id: 'q', prompt: '哪种气质？', options: [], directionCanvasId: 'canvas', directionNodeId: 'v3' }
  expect(canvasAssetFeedback('眼神更灵动', [node, other], ['v2'], 'canvas', question)?.target?.id).toBe('v3')
  expect(canvasAssetFeedback('眼神更灵动', [node, other], ['v2'], 'other', question)).toBeUndefined()
})

it('reads a renamed copy by content and keeps version, card and period evidence separate', async () => {
  const bytes = new TextEncoder().encode('version three')
  const mediaKey = '.oxlyc/drama-media/' + createHash('sha256').update(bytes).digest('hex') + '.png'
  const stored = { mediaKey, name: '妮刻娅', projectId: 'p', url: 'oxlyc-local://asset/p/' + mediaKey }
  const library = importDramaMasterTable({ roles: [], rows: [], scene_index: [],
    assets: { 人物资产: [['妮刻娅', '', '银带束发']], 道具资产: [], 场景资产: [] } })
  const doc = { library, generation: { [library.assets[0].id]: { history: [stored],
    writingByImage: { [mediaKey]: { prompt: '三分之四站姿，希腊式寝衣' } }, editedPrompts: { [mediaKey]: { prompt: '保留衣饰，眼神沉静' } } } },
    skillSource: { raw: { meta: { style: '18世纪哥特奇幻，写实电影质感' } } } } as unknown as LibraryDocument
  const fetch = vi.fn(async () => new Response(bytes))
  vi.stubGlobal('fetch', fetch)
  expect(await assetFeedbackSource(doc, 'p', node)).toMatchObject({ assetPrompt: '银带束发', versionPrompt: '三分之四站姿，希腊式寝衣',
    editedVersionPrompt: '保留衣饰，眼神沉静', projectStyle: '18世纪哥特奇幻，写实电影质感' })
  fetch.mockResolvedValue(new Response('a different picture with the same filename'))
  expect(await assetFeedbackSource(doc, 'p', node)).toBeUndefined()
})
