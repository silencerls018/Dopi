import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { importDramaMasterTable } from '../shared/drama/model'
import { addIdentityRule } from '../shared/drama/identity'
import { writeDramaDocument } from './libraryStore'
import { readDramaVideoAssets } from './videoAssetDirectory'
import { createDramaVideoLookup } from '../shared/drama/videoReferenceLookup'
import { findVideoCardImage } from '../shared/drama/videoCardSubmission'
import { buildDramaCardReference } from '../shared/drama/cardReference'

let root: string
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi-video-directory-')) })
afterEach(() => { vi.restoreAllMocks(); fs.rmSync(root, { recursive: true, force: true }) })

it('reuses unchanged published cards without retaining caller edits, and rechecks both files after external changes', () => {
  const library = importDramaMasterTable({ roles: [], rows: [], scene_index: [],
    assets: { 人物资产: [], 场景资产: [], 道具资产: [['灯', '', '台灯']] } })
  writeDramaDocument(root, 'p', 0, { library })
  const read = vi.spyOn(fs, 'readFileSync')
  const initial = readDramaVideoAssets(root, 'p')
  initial[0].aliases.push('只在本次查询里')
  expect(readDramaVideoAssets(root, 'p')[0].aliases).not.toContain('只在本次查询里')
  expect(read).toHaveBeenCalledTimes(1)
  const file = path.join(root, '.oxlyc/drama-assets.json')
  const backup = path.join(root, '.oxlyc/drama-assets.backup.json')
  function replace(target: string, name: string) {
    library.assets[0].name = name
    fs.writeFileSync(target, JSON.stringify({ version: 1, projectId: 'p', revision: 1, document: { library } }))
  }
  replace(file, '外部修改的台灯')
  expect(readDramaVideoAssets(root, 'p')[0].name).toBe('外部修改的台灯')
  replace(backup, '备份')
  read.mockImplementationOnce(() => { throw new Error('temporarily locked') })
  expect(readDramaVideoAssets(root, 'p')[0].name).toBe('备份')
  expect(readDramaVideoAssets(root, 'p')[0].name).toBe('外部修改的台灯')
  fs.writeFileSync(file, 'damaged')
  expect(readDramaVideoAssets(root, 'p')[0].name).toBe('备份')
  replace(backup, '更新后的备份')
  expect(readDramaVideoAssets(root, 'p')[0].name).toBe('更新后的备份')
  fs.unlinkSync(backup)
  expect(() => readDramaVideoAssets(root, 'p')).toThrow()
  fs.unlinkSync(file)
  expect(readDramaVideoAssets(root, 'p')).toEqual([])
})

it('publishes exact current card names, stable versions, source aliases and scene memberships before or after image generation', () => {
  const raw = {
    assets: { 人物资产: [], 场景资产: [], 道具资产: [['手表（机械）', '', '钢链'], ['手表（石英）', '', '黑色皮带'], ['银表', '', '银壳']] },
    roles: [], rows: [], canon: { prop: { 腕表: '手表（机械）' } },
    scene_index: [{ sc: '1-3', scname: '病房', props: ['腕表'] }, { sc: '1-4', scname: '电梯', props: ['手表（石英）'] }],
  }
  let library = importDramaMasterTable(raw)
  const [steel, quartz, silver] = library.assets
  steel.name = '父亲的表'
  library = addIdentityRule(library, { kind: 'merge', sourceId: silver.id, targetId: steel.id })
  const document = { library, generation: { [steel.id]: { selected: { projectId: 'p', url: 'oxlyc-local://asset/p/watch.png' } } },
    sceneCanvases: { '1-3': 'canvas-room' }, skillSource: { raw } }
  expect(readDramaVideoAssets(root, 'p')).toEqual([])
  writeDramaDocument(root, 'p', 0, document)
  const rows = readDramaVideoAssets(root, 'p')
  expect(rows).toHaveLength(2)
  expect(rows.find(r => r.id === steel.id)).toEqual({ id: steel.id, name: '父亲的表', category: 'prop', fromBreakdown: true,
    aliases: expect.arrayContaining(['手表（机械）', '手表1-3', '手表', '腕表', '银表']), sceneIds: ['1-3'],
    canvasIds: ['canvas-room'], sceneCanvases: { '1-3': 'canvas-room' }, imageUrl: 'oxlyc-local://asset/p/watch.png',
    finalImageUrl: 'oxlyc-local://asset/p/watch.png' })
  expect(rows.find(r => r.id === quartz.id)).toMatchObject({ name: '手表1-4', aliases: expect.arrayContaining(['手表', '手表（石英）']), sceneIds: ['1-4'] })
  expect(rows.find(r => r.id === quartz.id)).not.toHaveProperty('imageUrl')
  expect(() => readDramaVideoAssets(root, 'another-project')).toThrow()
  writeDramaDocument(root, 'p', 1, document)
  const file = path.join(root, '.oxlyc/drama-assets.json')
  fs.writeFileSync(file, 'damaged')
  expect(readDramaVideoAssets(root, 'p')).toEqual(rows)
  expect(fs.readFileSync(file, 'utf8')).toBe('damaged')
})

it('gives the user-picked working image the card name and exposes the other versions as distinct video references', () => {
  const library = importDramaMasterTable({ roles: [], rows: [], scene_index: [], canon: {},
    assets: { 人物资产: [], 场景资产: [], 道具资产: [['奖杯', '', '奖杯'], ['奖杯-1', '', '底座']] } })
  const cup = library.assets[0]
  const image = (name: string) => ({ projectId: 'p', mediaKey: name, url: 'oxlyc-local://asset/p/' + name })
  const [first, second, third] = ['a.png', 'b.png', 'c.png'].map(image)
  const generation = { [cup.id]: { history: [third, second, first], selected: first, provisional: second } }
  writeDramaDocument(root, 'p', 0, { library, generation })
  const views = () => readDramaVideoAssets(root, 'p').filter(row => row.imageUrl)
  expect(views().map(row => [row.name, row.imageUrl])).toEqual([
    ['奖杯', second.url], ['奖杯-2', first.url], ['奖杯-3', third.url],
  ])
  expect(views()[0].id).toBe(cup.id)
  expect(views()[0].finalImageUrl).toBe(first.url)
  expect(views().slice(1).every(row => !row.finalImageUrl)).toBe(true)
  expect(views()[0].imageVersionId).toBe(cup.id + ':image:b.png')
  expect(views()[1].sourceAssetId).toBe(cup.id)
  expect(views()[1].aliases).not.toContain('奖杯')
  const ids = views().map(row => row.id)
  writeDramaDocument(root, 'p', 1, { library, generation: { [cup.id]: { ...generation[cup.id], provisional: undefined } } })
  expect(views().map(row => row.imageUrl)).toEqual([first.url, second.url, third.url])
  expect(views()[0].id).toBe(ids[0])
  expect(views()[2].id).toBe(ids[2])
  expect(views()[0].imageVersionId).toBe(ids[1])
})

it('publishes the finalized turnaround for new references while an already placed portrait keeps its exact media URL', () => {
  const library = importDramaMasterTable({ roles: [], rows: [], scene_index: [], assets: {
    人物资产: [['林岚', '', '站姿']], 场景资产: [], 道具资产: [],
  } })
  const card = library.assets[0]
  const image = (key: string) => ({ projectId: 'p', mediaKey: key, url: 'oxlyc-local://asset/p/' + key })
  const [portrait, interim, sheet] = ['portrait', 'interim', 'sheet'].map(image)
  writeDramaDocument(root, 'p', 0, { library, generation: { [card.id]: {
    history: [sheet, interim, portrait], selected: sheet, provisional: interim,
    turnaroundSources: { sheet: 'portrait' },
  } } })
  const rows = readDramaVideoAssets(root, 'p')
  expect(rows[0]).toMatchObject({ id: card.id, imageVersionId: card.id + ':image:sheet', name: card.name, imageUrl: sheet.url })
  const placed = { title: card.name, result: { url: portrait.url }, meta: { dramaAssetId: card.id, dramaDisplayName: card.name } }
  expect(createDramaVideoLookup(rows)(placed)?.card).toMatchObject({
    sourceAssetId: card.id, id: card.id + ':image:portrait', name: card.name + '-1', imageUrl: portrait.url,
  })
  expect(placed.result.url).toBe(portrait.url)
})

it('references a lone scene candidate by the card name, preserves its numbered spelling and leaves multiple candidates for review', () => {
  const name = '五年前赛前冰场与球员通道'
  const library = importDramaMasterTable({ roles: [], rows: [], scene_index: [], assets: {
    人物资产: [], 场景资产: [[name, '', '闪回／监控']], 道具资产: [],
  } })
  const card = library.assets[0]
  const image = { projectId: 'p', mediaKey: 'rink.png', url: 'oxlyc-local://asset/p/rink.png' }
  const next = { ...image, mediaKey: 'rink2.png', url: 'oxlyc-local://asset/p/rink2.png' }
  const generation = { [card.id]: { status: 'review', history: [image] } }
  writeDramaDocument(root, 'p', 0, { library, generation })
  const rows = readDramaVideoAssets(root, 'p')
  const versionId = card.id + ':image:rink.png'
  expect(rows).toHaveLength(1)
  expect(rows[0].finalImageUrl).toBeUndefined()
  expect(rows[0]).toMatchObject({ id: card.id, name, imageUrl: image.url, imageVersionId: versionId, aliases: expect.arrayContaining([name + '-1']) })
  for (const id of [card.id, versionId]) {
    expect(findVideoCardImage('p', buildDramaCardReference('p', id, name), rows)?.url).toBe(image.url)
  }
  writeDramaDocument(root, 'p', 1, { library, generation: { [card.id]: { status: 'review', history: [next, image] } } })
  const choices = readDramaVideoAssets(root, 'p')
  expect(choices.map(row => [row.name, row.imageUrl])).toEqual([[name, undefined], [name + '-1', image.url], [name + '-2', next.url]])
  expect(findVideoCardImage('p', buildDramaCardReference('p', versionId, name), choices)?.url).toBe(image.url)
})
