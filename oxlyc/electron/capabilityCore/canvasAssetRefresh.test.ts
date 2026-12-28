import { expect, it } from 'vitest'
import { assetRefresh } from './canvasAssetRefresh'
import { CanvasDramaPublication, checkPublicationChoice } from './canvasDramaPublication'
import { canvasChatReceipt } from './canvasChatReceipts'
import { DRAMA_ANALYSIS_METHOD, dramaAnalysisTool } from '../shared/dramaAnalysisTool'

const taskId = 'c'.repeat(64)
const complete = { taskId, mode: 'analysis', status: 'analysis', total: 57, completed: 57, revision: 58, libraryRevision: 75 }
const publish = { action: 'publish', taskId, revision: complete.revision }
const scan = '重新扫描剧本里的资产并替换现有资产'
const retain = scan + '，保留已经生成或添加的图片，只补没有图片的资产'
const adopt = '请将《巨人养大的猎手》刚完成的57场新版分析清单加入全剧资产库，以最新清单为准，弃用此前的拆解结果，保留原图。'

it('按本轮用户指令确定整剧重扫策略，不接受模型追加的替换指令', () => {
  const turn = CanvasDramaPublication.begin(scan)
  expect(turn.request?.command).toBe(scan)
  expect(turn.rescanId).toBeTruthy()
  expect(CanvasDramaPublication.begin(scan).rescanId).not.toBe(turn.rescanId)
  expect(turn.policy.publicationMode).toBe('replace')
  expect(CanvasDramaPublication.begin(retain).policy).toMatchObject({ publicationMode: 'replace-keep-images', missingImages: true })
  expect(CanvasDramaPublication.begin(scan + '，不保留旧图').policy.publicationMode).toBe('replace')
  const draft = CanvasDramaPublication.begin('重新拆资产，之前的不要了')
  expect(draft.request).toBeUndefined()
  expect(draft.rescanId).toBeTruthy()
  expect(CanvasDramaPublication.begin('拆分剧本，保留已经生成或添加图片的，其他没有添加图片的重新生成').policy)
    .toMatchObject({ publicationMode: 'append', missingImages: true })
  expect(() => dramaAnalysisTool.build({ ...publish, publicationMode: 'replace' })).toThrow()
  expect(CanvasDramaPublication.begin('拆资产\nSC01 站台 日 内\n甲：' + scan).policy.publicationMode).toBe('append')
})

it.each([
  '角色：' + scan, '把这句话翻译成英文 “' + scan + '”', '可以替换现有资产吗？', '不要把现有资产全部替换',
  '重新扫描剧本里的资产，不要替换现有资产', '帮我替换现有资产的提示词', '替换全剧资产库里的图片',
  '如果重新扫描剧本并替换现有资产会怎样', '把其中一个角色替换掉', '先给我预览，确认后替换全剧资产',
  '别替换旧资产', '不要重新扫描，保留现有资产', '重新扫描并替换资产，先不入库', '保存剧本及站位并放置站位图，再拆解资产。',
])('不把咨询、单项修改或其他操作升级为整剧替换，%s', text => {
  expect(assetRefresh(text)).toBeUndefined()
  expect(CanvasDramaPublication.begin(text).policy.publicationMode).toBe('append')
})

it('拆解跨轮继续时保留原库版本，不能换目标；改口后不再继承替换', () => {
  const first = CanvasDramaPublication.begin(retain)
  first.delivery('start', { ...complete, status: 'collecting', completed: 0 })
  const pending = first.followup(retain)
  const next = CanvasDramaPublication.begin('继续', pending)
  expect(next.policy).toMatchObject({ publicationMode: 'replace-keep-images', expectedLibraryRevision: 75, missingImages: true })
  expect(next.delivery('submit', { ...complete, taskId: 'b'.repeat(64) })).toBe(false)
  expect(next.delivery('submit', complete)).toBe(true)
  expect(CanvasDramaPublication.begin('取消，先别入库', pending).policy.publicationMode).toBe('append')
})

it('已完成的清单按本轮查询回执保图替换，按钮不能暗藏删除范围', () => {
  const text = '关于“是否采用新版？”：' + adopt
  const turn = CanvasDramaPublication.begin(text)
  expect(() => turn.authorize(text, publish)).toThrow('status')
  turn.recordStatus(taskId, complete)
  turn.authorize(text, publish)
  expect(turn.policy).toMatchObject({ publicationMode: 'replace-keep-images', expectedLibraryRevision: 75 })
  const options = [{id: 'a', label: '加入全剧资产库', value: adopt}, {id: 'b', label: '取消', value: '取消'}]
  expect(() => checkPublicationChoice('怎么处理', { id: '1', prompt: '如何入库？', options })).toThrow('替换')
  options[0].label = '替换全剧资产，保留原图'
  expect(() => checkPublicationChoice('怎么处理', { id: '1', prompt: '如何入库？', options })).not.toThrow()
})

it('查询旧任务不能当作刚刚写入成功的回执', () => {
  const scope = { projectId: 'p', canvasId: 'c' }
  const result = { ...complete, status: 'published', openAction: { type: 'openDramaAssets', projectId: 'p', taskId } }
  const old = canvasChatReceipt(scope, DRAMA_ANALYSIS_METHOD, { action: 'status', taskId }, result)
  expect(old.dramaPublished).toBeUndefined()
  const now = canvasChatReceipt(scope, DRAMA_ANALYSIS_METHOD, publish,
    { ...result, added: 120, totalAssets: 120, alreadyPublished: false, publicationMode: 'replace-keep-images', preservedImages: 11 })
  expect(now.dramaPublished).toBe(true)
  expect(now.message).toContain('保留 11 张图')
})
