import { afterEach, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { assetFeedbackGuidance, assetFeedbackMode, feedbackTurnInstruction, isCardImageGeneration } from '../../../../electron/shared/canvasAssetFeedback'
import { canvasPromptRevision } from '../../../../electron/shared/canvasPromptRevision'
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
  const impression = '妮刻娅太丑了，而且我要得是真人电影'
  expect(canvasAssetFeedback(impression, [node], [], 'canvas')).toMatchObject({
    mode: 'readOnly', target: { id: node.id }, requests: [impression],
  })
  const rewrite = '只改提示词，先别出图'
  expect(canvasAssetFeedback(rewrite, [node], [], 'canvas', undefined, [
    { role: 'user', id: 'first', content: impression },
  ])?.requests).toEqual([impression, rewrite])
  expect(assetFeedbackGuidance).not.toContain('oxlyc_ask_user')
  expect(feedbackTurnInstruction('directions')).not.toContain('oxlyc_ask_user')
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

it.each(['这个按钮太丑了', '这个聊天框不好看', '我对你的回答不满意', '这句对白不自然',
  '我不想让你给我审美方向', '台词是“这张图太丑了”，先聊聊', '我只想让你给几个选择'])(
  'leaves ordinary feedback to the model with an image on the canvas: %s', text => {
    expect(assetFeedbackMode(text, true)).toBeUndefined()
    for (const selected of [[], [node.id]]) {
      expect(canvasAssetFeedback(text, [node], selected, 'canvas')).toBeUndefined()
    }
  })

it('keeps actual image opinions read-only, respects an explicit image and preserves legacy answers', () => {
  const other = { ...node, id: 'v2', title: '妮刻娅-2' }
  expect(canvasAssetFeedback('这张图太假了', [node, other], [other.id], 'canvas', undefined, [], undefined, node.id))
    .toMatchObject({ mode: 'readOnly', target: { id: node.id } })
  expect(canvasAssetFeedback('妮刻娅太丑了，重新生成一张', [node], [], 'canvas')).toBeUndefined()
  const question = { id: 'legacy', prompt: '选哪一种？', directionCanvasId: 'canvas', directionNodeId: node.id,
    options: [{ id: 'old', label: '保留原服装', value: '保留原服装和光线。' }] }
  const reply = '关于“选哪一种？”：保留原服装和光线。'
  expect(canvasAssetFeedback(reply, [node, other], [other.id], 'canvas', question))
    .toMatchObject({ mode: 'prompt', target: { id: node.id }, requests: [reply] })
})

it.each(['“优化提示词”这个按钮是干嘛的？', '每次我说“改提示词”你都弹按钮', '上次你修改提示词的时候出错了',
  '我说的是“修改资产库角色提示词”这句话', '每次我说改节点提示词你都弹窗', '优化提示词这个功能是干嘛的？',
  '该怎么修改节点提示词？', '只是举个例子：「更新这个节点的提示词」',
  '我明明没让你修改这个节点的提示词', '我刚才没有让你修改资产卡的提示词'])(
  'keeps mentions of editing commands out of the edit flow: %s', text => {
    expect(canvasPromptRevision(text)).toBeUndefined()
    expect(canvasAssetFeedback(text, [{ ...node, prompt: '已保存的原词' }], [node.id], 'canvas')).toBeUndefined()
  })

it('cannot authorize generation from an example in a card conversation', () => {
  const text = '资产库的邀请函用了这张图做底图，台词是“用豆包给我重新生成一张”'
  expect(isCardImageGeneration(text)).toBe(false)
  expect(assetFeedbackMode(text, true)).not.toBe('cardGenerate')
})

it('keeps affirmative instructions around quoted titles and replacement material', () => {
  expect(canvasPromptRevision('修改「妮刻娅-3」这个节点的提示词，把“远景”改为“特写”'))
    .toEqual({ source: 'canvas', write: true })
  expect(canvasPromptRevision('上次你修改提示词的时候出错了，这次请修改选中节点提示词并写回。'))
    .toEqual({ source: 'canvas', write: true })
  const text = '请把「妮刻娅-3」的原提示词改写一下，把“海边”换成“松林”，先贴给我'
  expect(canvasAssetFeedback(text, [node], [], 'canvas')).toMatchObject({ mode: 'prompt', requests: [text] })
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
