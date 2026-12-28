import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { importDramaMasterTable, type DramaLibrary } from '../shared/drama/model'
import { splitBreakdownUnits } from '../shared/drama/originalBreakdownUnits'
import type { AnalysisPublicationMode } from '../shared/drama/publicationMode'
import { publishAnalysisCards } from './analysisPublication'
import { replacementImages } from './analysisReplacement'
import { readDramaDocument, saveDramaImage, writeDramaDocument } from './libraryStore'
import { restoreDramaBackup } from './libraryBackup'

const projectId = 'isolated-asset-test'
const taskId = 'f'.repeat(64)
const script = '场 1 车站候车室 内景 日\n小林在候车室接过车票。'
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j8l8AAAAASUVORK5CYII=', 'base64')
const units = splitBreakdownUnits(script)
let root: string

function raw(scene = '车站候车室', prompt = '', prop = '车票', key = 'new') {
  return {
    scene_index: [{ sc: '1', scname: scene, props: [prop] }],
    roles: [{ key, name: '小林' }],
    assets: { 人物资产: [['小林', '1', prompt]], 场景资产: [], 道具资产: [[prop, '1', prompt]] },
    rows: [{ sc: '1', scname: scene, role_key: key, asset: '小林', state: '无', fit: '青年', scenes: [], props: [prop] }],
  }
}

function task(values: Record<string, unknown> = {}) {
  const sourceRef = { attachmentUrl: 'sample', textSha256: createHash('sha256').update(script).digest('hex') }
  fs.writeFileSync(path.join(root, '.oxlyc/drama-analysis', taskId + '.json'), JSON.stringify({
    version: 1, projectId, taskId, revision: 7, status: 'analysis', mode: 'analysis', units, raw: raw(),
    total: units.length, completed: units.length, isWhole: true, sourceRef, ...values,
  }))
}

function oldLibrary(scene = '候车室', status = 'failed') {
  const library = importDramaMasterTable(raw(scene, '旧稿', '雨伞', 'old'))
  const [person, prop] = library.assets
  const portrait = saveDramaImage(root, projectId, '原图', png)
  const sheet = saveDramaImage(root, projectId, '三视图', Buffer.concat([png, Buffer.from('sheet')]))
  const upload = saveDramaImage(root, projectId, '手动上传', Buffer.concat([png, Buffer.from('upload')]))
  const other = saveDramaImage(root, projectId, '旧稿道具', Buffer.concat([png, Buffer.from('prop')]))
  const generation = {
    [person.id]: {
      status, history: [upload, sheet, portrait], selected: sheet, turnaroundSources: { [sheet.mediaKey]: portrait.mediaKey },
      editedPrompts: { [upload.mediaKey]: { prompt: '图上保存的手改词' } }, error: '上次重试失败', batchId: 'stale',
      sourcesByImage: { [portrait.mediaKey]: [{ sourceId: prop.id, sourceName: '雨伞', mediaKey: other.mediaKey }] },
    },
    [prop.id]: { status: 'review', history: [other] },
  }
  const source = { html: '旧表', skillId: 'old', promptSource: 'old', version: '1', sha256: 'old', script, sourceChecked: true, raw: {} }
  const document = {
    version: 1, library, generation, layout: { [person.id]: { x: 11, y: 22 } },
    generationBatches: { stale: {} }, pendingImageWriting: {}, referenceHtml: { name: '旧版', html: '旧版' }, imagePromptLanguage: 'en',
    skillSource: source, appliedAnalysisTasks: ['old'], importedBreakdown: true,
    sceneCanvases: { '1': 'existing', '2': 'stale' },
  }
  writeDramaDocument(root, projectId, 0, document)
  return { person, prop, document, portrait, sheet, upload, other }
}

const read = () => readDramaDocument(root, projectId)
const publish = (mode: AnalysisPublicationMode, revision?: number, active?: () => void) =>
  publishAnalysisCards(root, projectId, taskId, 7, active, mode, revision)

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'drama-analysis-replace-'))
  fs.mkdirSync(path.join(root, '.oxlyc/drama-analysis'), { recursive: true })
  fs.writeFileSync(path.join(root, '.oxlyc/project.json'), JSON.stringify({
    id: projectId, payload: { generationCanvases: [{ id: 'existing', name: '手工关联' }] },
  }))
  task()
})
afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

it('整剧保图替换只使用新场号和关联，不混回旧稿内容，保留三视图、候选、手改与可恢复的未匹配卡', async () => {
  const { person, prop, document, portrait, sheet, upload, other } = oldLibrary()
  await expect(publish('append')).rejects.toThrow('场号')
  const first = await publish('replace-keep-images', 1)
  expect(first).toMatchObject({ libraryRevision: 2, mode: 'replace-keep-images', total: 2, preservedImages: 3,
    preservedCards: 1, unmatchedCards: 1, alreadyPublished: false })
  const { document: result } = read()
  const library = result?.library as DramaLibrary
  expect(library.assets.map(a => a.canonicalName)).toEqual(['小林', '车票'])
  expect(library.assets[0].usages).toHaveLength(1)
  expect(library.assets[0]).toMatchObject({ prompt: '', subjectId: 'role:new' })
  expect(library.scenes).toEqual([{ id: '1', name: '车站候车室', fragments: [] }])
  expect(result).toMatchObject({ imagePromptLanguage: 'en', importedScript: script, appliedAnalysisTasks: [taskId] })
  expect(result?.sceneCanvases).toEqual({ '1': 'existing' })
  expect(result?.layout).toEqual({})
  for (const field of ['generationBatches', 'pendingImageWriting', 'referenceHtml', 'skillSource', 'importedBreakdown'])
    expect(result).not.toHaveProperty(field)
  expect(result?.generation).toEqual({
    [person.id]: {
      status: 'ready', history: [upload, sheet, portrait], selected: sheet,
      editedPrompts: document.generation[person.id].editedPrompts,
      turnaroundSources: { [sheet.mediaKey]: portrait.mediaKey },
      sourcesByImage: { [portrait.mediaKey]: [{ sourceId: null, sourceName: '雨伞', mediaKey: other.mediaKey, pinned: true }] },
    },
  })
  expect(await publish('replace-keep-images', 1)).toMatchObject({ alreadyPublished: true, backupName: first.backupName })
  expect(read().revision).toBe(2)
  const target = path.join(root, 'restore')
  fs.mkdirSync(target)
  restoreDramaBackup(target, projectId, fs.readFileSync(path.join(root, first.backupName!)))
  const restored = readDramaDocument(target, projectId)
  expect(restored.document?.generation).toMatchObject({ [prop.id]: { status: 'review', history: [other] } })
  expect(fs.existsSync(path.join(target, other.mediaKey))).toBe(true)
})

it('已经追加过的同一任务可明确改为全量替换，重试幂等，原文件和备份都在', async () => {
  const { other } = oldLibrary('车站候车室')
  expect(await publish('append')).toMatchObject({ total: 3, alreadyPublished: false })
  expect(await publish('append')).toMatchObject({ total: 3, alreadyPublished: true })
  const first = await publish('replace', 2)
  expect(first).toMatchObject({ libraryRevision: 3, total: 2, preservedCards: 0, unmatchedCards: 0, alreadyPublished: false })
  expect(read().document?.generation).toEqual({})
  expect(read().document?.appliedAnalysisTasks).toEqual([taskId])
  expect(fs.existsSync(path.join(root, other.mediaKey))).toBe(true)
  expect(fs.existsSync(path.join(root, first.backupName!))).toBe(true)
  expect(await publish('replace', 2)).toMatchObject({ alreadyPublished: true })
  expect(read().revision).toBe(3)
})

it('只在本次完整工作稿校验通过后写入新的原版总表', async () => {
  oldLibrary()
  task({ status: 'ready', mode: 'full', html: '<h1>新稿</h1>', raw: raw('车站候车室', '新词'),
    skillId: 'fresh', skillVersion: '2', promptSource: '内置', skillSha: 'digest' })
  await expect(publish('append')).rejects.toThrow('预览')
  await publish('replace', 1)
  expect(read().document).toMatchObject({ skillSource: {
    skillId: 'fresh', version: '2', sourceChecked: true, html: '<h1>新稿</h1>', script,
  } })
})

it('拒绝过时的库修订、部分范围、损坏的绑定、未授权终止和备份失败，项目原样保留', async () => {
  const { portrait } = oldLibrary()
  const initial = read()
  await expect(publish('replace', 0)).rejects.toThrow('资产库已更新')
  task({ isWhole: false })
  await expect(publish('replace', 1)).rejects.toThrow('全剧')
  task({ sourceRef: { attachmentUrl: 'bad', textSha256: 'other' } })
  await expect(publish('replace', 1)).rejects.toThrow('附件')
  task()
  let calls = 0
  await expect(publish('replace', 1, () => {
    if (++calls === 2) throw new Error('已中止')
  })).rejects.toThrow('已中止')
  fs.writeFileSync(path.join(root, portrait.mediaKey), 'broken')
  await expect(publish('replace', 1)).rejects.toThrow('备份失败')
  expect(read()).toEqual(initial)
})

it('保留已上传未定稿的候选，年龄不一致、身份重名或未决时绝不自动套用', () => {
  const { person, document, upload } = oldLibrary()
  const next = importDramaMasterTable(raw(), undefined, true)
  document.generation = { [person.id]: { history: [upload], status: 'review' } }
  expect(replacementImages(next, document, true)).toMatchObject({
    generation: { [person.id]: { status: 'review', history: [upload] } }, preservedCards: 1, preservedImages: 1,
  })
  next.assets[0].ageStage = '七岁'
  person.ageStage = '十八岁'
  expect(replacementImages(next, document, true).preservedCards).toBe(0)
  person.ageStage = '七岁'
  next.assets.push({ ...next.assets[0], canonicalName: '第二人', subjectId: 'role:other', id: 'another' })
  expect(replacementImages(next, document, true).preservedCards).toBe(0)
  next.assets.pop()
  person.identityReview = { candidateIds: [], reason: '身份不明', originalName: '小林' }
  expect(replacementImages(next, document, true).preservedCards).toBe(0)
})

it.each(['running', 'recoverable'])('不重置正在执行或仍可找回的生图任务 %s', async status => {
  oldLibrary(undefined, status)
  await expect(publish('replace', 1)).rejects.toThrow('找回')
  expect(read().revision).toBe(1)
})

it('变更已发布的库后，旧确认过期。用户重新明确替换可覆盖后续变更', async () => {
  const first = await publish('replace', 0)
  expect(first.backupName).toBeUndefined()
  const doc = read().document!
  const library = doc.library as DramaLibrary
  library.assets[0].prompt = '后来编辑'
  writeDramaDocument(root, projectId, 1, doc)
  await expect(publish('replace', 0)).rejects.toThrow('资产库已更新')
  expect(read().revision).toBe(2)
  const second = await publish('replace', 2)
  expect(second).toMatchObject({ alreadyPublished: false, libraryRevision: 3 })
  expect((read().document?.library as DramaLibrary).assets[0].prompt).toBe('')
  expect(second.backupName).toMatch(/\.zip$/u)
})

it('跨卡片复用同一张图时，回执按文件去重并分别保留暂用和多选分组', () => {
  const { person, document, upload } = oldLibrary()
  const next = importDramaMasterTable(raw('车站候车室', '', '雨伞'), undefined, true)
  const other = document.library.assets[1]
  const item = { ...upload, uploadBatch: 'batch' }
  const generation = {
    [person.id]: { history: [item], provisional: item, status: 'review' },
    [other.id]: { history: [item], status: 'review', finalDemoted: true },
  }
  const result = replacementImages(next, { ...document, generation }, true)
  expect(result).toMatchObject({ preservedImages: 1, preservedCards: 2, unmatchedCards: 0 })
  expect(result.generation[person.id]).toMatchObject({ provisional: item, history: [item] })
  expect(result.generation[next.assets[1].id]).toMatchObject({ finalDemoted: true, history: [item] })
})
