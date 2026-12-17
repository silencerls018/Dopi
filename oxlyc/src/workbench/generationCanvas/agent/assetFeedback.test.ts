import { afterEach, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { assetFeedbackMode } from '../../../../electron/shared/canvasAssetFeedback'
import { importDramaMasterTable } from '../../dramaAssets/model'
import type { LibraryDocument } from '../../dramaAssets/librarySession'
import { canvasAssetFeedback } from './assetFeedback'
import { feedbackCardCandidates } from './assetFeedbackCards'
import type { WorkbenchAiMessage } from '../../ai/workbenchAiTypes'
import { assetFeedbackSource } from './assetFeedbackSource'

const node = { id: 'v3', title: '妮刻娅-3', kind: 'asset' as const, position: { x: 0, y: 0 },
  result: { id: 'file', type: 'image' as const, url: 'oxlyc-local://asset/p/export/Nycea-3.png', createdAt: 1 } }
afterEach(() => vi.unstubAllGlobals())

it('keeps saving a breakdown separate from writing a selected card prompt', () => {
  for (const message of ['把拆解清单保存到全剧资产库，提示词留空', '把这13个角色保存到资产库', '保存清单到资产库']) {
    expect(assetFeedbackMode(message, false)).toBeUndefined()
    expect(canvasAssetFeedback(message, [node], [node.id], 'canvas')).toBeUndefined()
  }
  expect(assetFeedbackMode('把选中资产卡的提示词保存到资产库', true)).toBe('cardWrite')
  expect(assetFeedbackMode('把清单中女主角的提示词保存到全剧资产库', true)).toBe('cardWrite')
})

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

it('keeps project asset workflows available with a visual node selected', () => {
  for (const text of ['帮我拆资产，再重写提示词', '给全剧资产库的人物重写提示词', '改写资产库里的角色提示词']) {
    expect(canvasAssetFeedback(text, [node], [node.id], 'canvas')).toBeUndefined()
  }
  expect(canvasAssetFeedback('先别拆资产，只改这张图的提示词', [node], [node.id], 'canvas')?.mode).toBe('prompt')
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

it('follows the user’s corrections back to the named formal card through a misleading assistant reply', () => {
  const video = {id:'video',kind:'video' as const,title:'第2镜',prompt:'视频推镜',position:{x:0,y:0}}
  const names = ['洗手间', '餐厅'].map(name => ({ id:name, name, canonicalName:name, sourceName:name, archived:false }))
  const history: WorkbenchAiMessage[] = []
  for (const text of ['洗手间的灯光太亮了，压暗，然后又冷暖对比，整体是非常暗的','提示词重新写','不是让你生成，是重新写提示词',
    '不生成', '我说的是资产提示词，不是让你改视频提示词', '按照现有的提示词，结合我的需求改下提示词，然后贴给我就行','贴给我']) {
    const feedback = canvasAssetFeedback(text,[video],['video'],'board',undefined,history)!
    expect(['prompt','cardDraft']).toContain(feedback.mode)
    expect(feedback.target?.id).not.toBe('video')
    expect(feedbackCardCandidates(names,feedback.requests).map(card => card.id), text).toEqual(['洗手间'])
    history.push({id:'u'+history.length,role:'user',content:text},{id:'a'+history.length,role:'assistant',content:'已经修改两个视频节点。'})
  }
  expect(canvasAssetFeedback('不生成', [video], [], 'board')).toBeUndefined()
  expect(canvasAssetFeedback('贴给我', [video], [], 'board')).toBeUndefined()
  for (const explicit of ['不是让你改资产提示词，是修改视频节点的提示词', '不要改视频，给我重新生成一张']) {
    expect(canvasAssetFeedback(explicit,[video],['video'],'board',undefined,history)).toBeUndefined()
  }
})

it('uses exact names and requires confirmation for two looks sharing the same scene name', () => {
  const cards = ['白天洗手间','夜间洗手间'].map(name => ({id:name,name,canonicalName:'洗手间',sourceName:name,archived:false}))
  expect(feedbackCardCandidates(cards,['洗手间的灯光太亮了'])).toHaveLength(2)
  expect(feedbackCardCandidates(cards,['夜间洗手间'])).toEqual([cards[1]])
  expect(feedbackCardCandidates(cards,['所指资产卡「白天洗手间」[不存在]'])).toEqual([])
  expect(feedbackCardCandidates(cards,['厨房的光线太亮了'],'白天洗手间')).toEqual([])
})
