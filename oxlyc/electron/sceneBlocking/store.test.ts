import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { writeDramaDocument } from '../dramaAssets/libraryStore'
import { blockingActorColor, resolveBlockingColors, type SceneBlockingSave } from '../shared/sceneBlocking'
import { adoptSceneBlockingImage, inspectSceneBlocking, listSceneBlocking, saveSceneBlocking } from './store'
import { blockingScriptCatalog } from './scriptCatalog'

const media = vi.hoisted(() => ({ resolve: vi.fn(), cached: vi.fn() }))
vi.mock('../assets/localAssetFile', () => ({ absolutePathFromLocalAssetUrl: media.resolve }))
vi.mock('../assets/projectAssetStore', () => ({ findProjectAssetPathByOriginalUrl: media.cached }))

const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j8l8AAAAASUVORK5CYII='
const projectId = 'one'
const sceneId = 'EP01-S07'
const actor = { id: 'role-1', name: '维克托', x: 30, y: 70, facing: 180 }
let root: string
function save(change: Partial<SceneBlockingSave> = {}) {
  return saveSceneBlocking(root, { projectId, sceneId, expectedRevision: 0, patch: {}, ...change })
}
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi-blocking-')) })
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }) })

describe('project scene blocking persistence', () => {
  it('merges both sides of a cut atomically, replays safely and keeps revisions and projects isolated', () => {
    const cut = { first: { end: 'A' as const }, second: { start: { fromShotId: 'first' } } }
    const change = { patch: { shotEndpoints: cut } }
    expect(save(change).record).toMatchObject({ revision: 1, shotEndpoints: cut })
    expect(save(change).record?.revision).toBe(1)
    expect(save({ expectedRevision: 1, patch: { shotEndpoints: { second: { end: 'B' }, third: { start: { fromShotId: 'second' } } } } }).record?.shotEndpoints)
      .toMatchObject({ second: { start: { fromShotId: 'first' }, end: 'B' }, third: { start: { fromShotId: 'second' } } })
    expect(() => save({ expectedRevision: 1, patch: { shotEndpoints: { second: { start: null }, third: null } } })).toThrow('已更新')
    expect(save({ expectedRevision: 2, patch: { shotEndpoints: { second: { start: null }, third: null } } }).record?.shotEndpoints)
      .toEqual({ first: { end: 'A' }, second: { end: 'B' } })
    expect(() => save({ expectedRevision: 3, patch: { shotEndpoints: { second: { start: { fromShotId: 'second' } } } } })).toThrow('上一镜')
    expect(inspectSceneBlocking(root, { projectId, sceneId: 'other' }).record).toBeNull()
    const secondProject = path.join(root, 'second-project')
    fs.mkdirSync(secondProject)
    const independent = saveSceneBlocking(secondProject, { projectId: 'other-project', sceneId, expectedRevision: 0,
      patch: { shotEndpoints: { first: { end: 'B' } } } })
    expect(independent.record?.shotEndpoints).toEqual({ first: { end: 'B' } })
    expect(inspectSceneBlocking(root, { projectId, sceneId }).record?.shotEndpoints?.first).toEqual({ end: 'A' })
    expect(save({ expectedRevision: 3, patch: { shotEndpoints: { first: { start: 'none', end: 'none' } } } }).record?.shotEndpoints?.first)
      .toEqual({ start: 'none', end: 'none' })
  })
  it('recognizes the same unambiguous legacy scene canvases as production, including leading zeros and opt-outs', () => {
    const library = { scenes: [{ id: '01' }, { id: '02' }, { id: '03' }] }
    writeDramaDocument(root, projectId, 0, { library })
    const canvases = [
      { id: 'one', name: '1' }, { id: 'two-a', name: '02' }, { id: 'two-b', name: '02' },
      { id: 'three', name: '03' }, { id: 'free', name: '草图' },
    ]
    const projectFile = path.join(root, '.oxlyc/project.json')
    fs.writeFileSync(projectFile, JSON.stringify({ id: projectId, payload: { generationCanvases: canvases } }))
    const sceneFor = (canvasId: string) => inspectSceneBlocking(root, { projectId, canvasId }).sceneId
    expect(sceneFor('one')).toBe('01')
    expect(sceneFor('two-a')).toBeNull()
    expect(sceneFor('free')).toBeNull()
    save({ sceneId: '03', patch: { A: { description: '三号场' } } })
    expect(sceneFor('three')).toBe('03')
    writeDramaDocument(root, projectId, 1, { library, sceneCanvases: { '03': '' } })
    expect(sceneFor('three')).toBeNull()
    expect(inspectSceneBlocking(root, { projectId, sceneId: '03' }).record?.canvasId).toBeUndefined()
    canvases[0].name = '改成普通画布'
    fs.writeFileSync(projectFile, JSON.stringify({ id: projectId, payload: { generationCanvases: canvases } }))
    expect(sceneFor('one')).toBeNull()
  })

  it('identifies officially linked scenes before any plan; unrelated canvases stay free', () => {
    writeDramaDocument(root, projectId, 0, { sceneCanvases: { [sceneId]: 'canvas1' }, library: { scenes: [{ id: sceneId }] } })
    expect(inspectSceneBlocking(root, { projectId, canvasId: 'canvas1' })).toEqual({ sceneId, canvasId: 'canvas1', record: null, readyA: false, readyB: false })
    expect(inspectSceneBlocking(root, { projectId, canvasId: 'free' }).sceneId).toBeNull()
    expect(listSceneBlocking(root, projectId)).toHaveLength(1)
    expect(() => save({ patch: { canvasId: 'free' } })).toThrow('不匹配')
    expect(() => save({ sceneId: 'EP02-S07', patch: { canvasId: 'canvas1' } })).toThrow('不匹配')
    save({ patch: { A: { actors: [actor] } } })
    writeDramaDocument(root, projectId, 1, { sceneCanvases: { [sceneId]: 'moved' }, library: { scenes: [{ id: sceneId }] } })
    expect(inspectSceneBlocking(root, { projectId, canvasId: 'moved' }).record?.canvasId).toBe('moved')
    expect(inspectSceneBlocking(root, { projectId, canvasId: 'canvas1' }).sceneId).toBeNull()
  })

  it('uses the scene directory when a legacy record for 01 points to 1-7, preserving its adopted image', () => {
    const image = save({ sceneId: '01', patch: { canvasId: 'c7' }, images: { A: png } }).record!.A.image
    const file = path.join(root, '.oxlyc/scene-blocking.json')
    const before = fs.readFileSync(file, 'utf8')
    const canvases = [{ id: 'c1', name: '1-1' }, { id: 'c7', name: '1-7' }]
    fs.writeFileSync(path.join(root, '.oxlyc/project.json'), JSON.stringify({ id: projectId, payload: { generationCanvases: canvases } }))
    writeDramaDocument(root, projectId, 0, { library: { scenes: [{ id: '01' }, { id: '07' }] }, sceneCanvases: { '01': 'c1', '07': '' } })
    const first = inspectSceneBlocking(root, { projectId, canvasId: 'c1' })
    expect(first).toMatchObject({ sceneId: '01', canvasId: 'c1', readyA: true, record: { canvasId: 'c1', A: { image } } })
    expect(listSceneBlocking(root, projectId)).toContainEqual(first)
    expect(inspectSceneBlocking(root, { projectId, canvasId: 'c7' }).sceneId).toBeNull()
    expect(inspectSceneBlocking(root, { projectId, sceneId: '07' })).toMatchObject({ record: null, canvasUnlinked: true })
    for (const scene of ['01', '07']) {
      expect(() => inspectSceneBlocking(root, { projectId, sceneId: scene, canvasId: 'c7' })).toThrow('不匹配')
      expect(() => save({ sceneId: scene, patch: { canvasId: 'c7' } })).toThrow('不匹配')
    }
    expect(fs.readFileSync(file, 'utf8')).toBe(before)
    const saved = save({ sceneId: '01', expectedRevision: 1 })
    expect(saved.record?.A.image).toEqual(image)
    expect(JSON.parse(fs.readFileSync(file, 'utf8')).records[0].canvasId).toBe('c1')
  })

  it('blocks a legacy canvas contradicted by its video nodes without guessing an episode or interpreting shot numbers', () => {
    const first = save({ sceneId: '01', patch: { canvasId: 'old' }, images: { A: png } })
    const canvas = (id: string, name: string, titles: string[]) => ({ id, name,
      snapshot: { nodes: titles.map(title => ({ kind: 'video', title })) } })
    const canvases = [canvas('old', '1-7', ['SCENE 07 · 节点 01', 'SCENE 07 · 节点 02']),
      canvas('other', '2-1', ['SCENE 01 · 节点 01']), canvas('shots', '草稿', ['节点 07 · 特写']),
      canvas('mixed', '拼接', ['SCENE 01 · 节点 01', 'SCENE 07 · 节点 01'])]
    fs.writeFileSync(path.join(root, '.oxlyc/project.json'), JSON.stringify({ id: projectId, payload: { generationCanvases: canvases } }))
    expect(inspectSceneBlocking(root, { projectId, sceneId: '01' })).toMatchObject({
      canvasUnlinked: true, readyA: true, record: { A: { image: first.record!.A.image } },
    })
    for (const { id: canvasId } of canvases) expect(inspectSceneBlocking(root, { projectId, canvasId }).sceneId).toBeNull()
    expect(() => inspectSceneBlocking(root, { projectId, sceneId: '02', canvasId: 'old' })).toThrow('不匹配')
    expect(save({ sceneId: '01', expectedRevision: 1, patch: { A: { description: '调整' } } }).canvasUnlinked).toBe(true)
    expect(inspectSceneBlocking(root, { projectId, sceneId: '01' }).record?.canvasId).toBeUndefined()
    for (const canvasId of ['shots', 'mixed']) expect(inspectSceneBlocking(root, { projectId, sceneId: '02', canvasId }).sceneId).toBe('02')
    writeDramaDocument(root, projectId, 0, { sceneCanvases: { '01': 'other' } })
    expect(inspectSceneBlocking(root, { projectId, sceneId: '01' }).canvasId).toBe('other')
  })

  it('shares a stable scene and actual image across independently opened entry points', () => {
    const request = { patch: { canvasId: 'canvas1', A: { actors: [actor], description: '维克托在长凳旁' } }, images: { A: png } }
    const s = save(request)
    expect(s.readyA).toBe(true)
    expect(s.record?.revision).toBe(1)
    expect(save(request)).toEqual(s)
    expect(inspectSceneBlocking(root, { projectId, canvasId: 'canvas1' })).toEqual(s)
    expect(() => save({ sceneId: 'EP02-S07', patch: { canvasId: 'canvas1' } })).toThrow('不匹配')
    expect(() => inspectSceneBlocking(root, { projectId: 'other', sceneId })).toThrow('另一个项目')
    expect(() => save({ patch: { A: { actors: [] } } })).toThrow('已更新')
    expect(blockingActorColor(actor.id)).not.toEqual(blockingActorColor('role-2'))
    fs.unlinkSync(path.join(root, s.record!.A.image!.mediaKey))
    expect(inspectSceneBlocking(root, { projectId, sceneId }).readyA).toBe(false)
    expect(save({ expectedRevision: 1, ...request }).readyA).toBe(true)
    fs.appendFileSync(path.join(root, s.record!.A.image!.mediaKey), 'damaged')
    expect(inspectSceneBlocking(root, { projectId, sceneId }).readyA).toBe(false)
    expect(save({ expectedRevision: 2, ...request }).readyA).toBe(true)
  })

  it('keeps A through a failed B request and clears stale images after a meaningful change', () => {
    save({ patch: { movement: '挡门', A: { description: '位于门内' } }, images: { A: png } })
    expect(() => save({ expectedRevision: 1, images: { B: 'https://invalid.example/' } })).toThrow()
    expect(inspectSceneBlocking(root, { projectId, sceneId })).toMatchObject({ readyA: true, readyB: false, record: { revision: 1 } })
    const s = save({ expectedRevision: 1, patch: { bindings: { take1: 'A', take2: 'transition', take3: 'B' } }, images: { B: png } })
    expect(s).toMatchObject({ readyA: true, readyB: true })
    const changed = save({ expectedRevision: 2, patch: { movement: '走向门外', bindings: { take3: null } } })
    expect(changed).toMatchObject({ readyA: true, readyB: false, record: { bindings: { take1: 'A', take2: 'transition' } } })
    expect(changed.record!.bindings.take3).toBeUndefined()
    expect(save({ expectedRevision: 3, patch: { A: { description: '现在位于门外' } } }).readyA).toBe(false)
  })

  it('can add the first written positions to existing drawings and retry the save without losing either file', () => {
    const first = save({ patch: { movement: '起身', A: { prompt: '人物坐在窗前', description: '  ' }, B: { prompt: '人物站在窗前' } },
      images: { A: png }, syncToCanvas: true })
    const both = save({ expectedRevision: 1, images: { B: png }, referenceImageKey: first.record!.A.image!.mediaKey, syncToCanvas: true })
    const addText = { expectedRevision: 2, patch: {
      A: { prompt: '人物坐在窗前', actors: [], anchors: [], description: '林岚坐在窗前' },
      B: { description: '林岚站在窗前' }, bindings: { shot: 'transition' as const },
    } }
    const updated = save(addText)
    expect(updated).toMatchObject({ readyA: true, readyB: true, record: { revision: 3,
      A: { description: '林岚坐在窗前', image: both.record!.A.image },
      B: { description: '林岚站在窗前', image: both.record!.B.image },
    } })
    expect(save(addText)).toEqual(updated)
    expect(inspectSceneBlocking(root, { projectId, sceneId })).toEqual(updated)
    expect(save({ expectedRevision: 3, patch: { A: { description: '林岚站在门边' } } })).toMatchObject({ readyA: false, readyB: false })
  })

  it('invalidates drawings when the first description also changes a prompt, board or movement', () => {
    save({ patch: { movement: '出门', A: { prompt: '开场' } }, images: { A: png, B: png } })
    const changed = save({ expectedRevision: 1, patch: { movement: '进门',
      A: { prompt: '新开场', description: '站在窗边' }, B: { description: '门口' } } })
    expect(changed).toMatchObject({ readyA: false, readyB: false })
    save({ expectedRevision: 2, patch: { A: { description: '', actors: [actor] }, B: { description: '' } }, images: { A: png, B: png } })
    expect(save({ expectedRevision: 3, patch: {
      A: { description: '与原有站位板不同' }, B: { description: '右侧', anchors: [{ label: '门', x: 90, y: 45 }] },
    } })).toMatchObject({ readyA: false, readyB: false })
  })

  it('rejects invalid image types, duplicate identities and a B image without movement', () => {
    expect(() => save({ images: { A: 'data:image/jpeg;base64,' + png.split(',')[1] } })).toThrow('图片内容')
    expect(() => save({ patch: { A: { actors: [actor, actor] } } })).toThrow('人物身份重复')
    expect(() => save({ images: { B: png } })).toThrow('调度')
    expect(listSceneBlocking(root, projectId)).toEqual([])
  })

  it('persists text-only per-shot positions and reverse, normalizes static shots and clears only the requested keys', () => {
    const patch = { bindings: { n1: 'reverse' as const }, shotPositions: {
      n2: { start: '  门口 ', end: '门口' }, n3: { start: '窗边', end: '吧台' },
    } }
    const first = save({ patch })
    expect(first.record?.shotPositions).toEqual({ n2: { start: '门口' }, n3: { start: '窗边', end: '吧台' } })
    expect(inspectSceneBlocking(root, { projectId, sceneId }).record).toEqual(first.record)
    expect(save({ patch, expectedRevision: 1 }).record?.revision).toBe(1)
    const second = save({ expectedRevision: 1, patch: { bindings: { n1: null }, shotPositions: { n3: null } } })
    expect(second.record?.bindings).toEqual({})
    expect(second.record?.shotPositions).toEqual({ n2: { start: '门口' } })
  })

  it('keeps the generated second image paired with its actual opening reference', () => {
    const A = save({ patch: { movement: '走到门口' }, images: { A: png }, syncToCanvas:true })
    const referenceImageKey = A.record!.A.image!.mediaKey
    const B = save({ expectedRevision:1, images:{B:png}, referenceImageKey, syncToCanvas:true })
    expect(B.record!.B.image).toMatchObject({referenceImageKey,syncToCanvas:true})
    const revised = save({expectedRevision:2,patch:{A:{prompt:'新开场布局'}}})
    expect(revised).toMatchObject({readyA:false,readyB:false})
    expect(() => save({expectedRevision:3,images:{B:png},referenceImageKey})).toThrow('开场图已更新')
  })

  it('assigns conflicting identities distinguishable colours and keeps them across scenes and retries', () => {
    const hue = (color: string) => Number(color.match(/[\d.]+/)![0])
    const close = Array.from({ length: 1500 }, (_, i) => 'cast-' + i)
      .find(id => Math.abs(hue(blockingActorColor(id)) - hue(blockingActorColor(actor.id))) < 1)!
    const a = save({ patch: { A: { actors: [actor] } } })
    const newActor = { ...actor, id: close, name: '新角色' }
    const second = { sceneId: '02', patch: { A: { actors: [newActor] } } }
    expect(() => save({ ...second, expectedColors: { [close]: blockingActorColor(close) } })).toThrow('配色')
    const b = save(second)
    expect(b.colors?.[actor.id]).toBe(a.colors?.[actor.id])
    expect(b.colors?.[close]).not.toBe(blockingActorColor(close))
    expect(inspectSceneBlocking(root, { projectId, sceneId }).colors).toEqual(b.colors)
    expect(b.colors).toEqual(resolveBlockingColors(a.colors!, [newActor.id]))
    expect(JSON.parse(fs.readFileSync(path.join(root, '.oxlyc/scene-blocking.json'), 'utf8')).colors).toEqual(b.colors)
  })

  it('preserves unambiguous legacy diagram colours and only reopens frames that would change colour', () => {
    const hue = (id: string) => Number(blockingActorColor(id).match(/[\d.]+/)![0])
    const close = Array.from({ length: 1500 }, (_, i) => 'z-role-' + i).find(id => Math.abs(hue(id) - hue(actor.id)) < 1)!
    save({ patch: { A: { actors: [actor] }, movement: '入场', B: { actors: [{ ...actor, id: close }] } }, images: { A: png, B: png } })
    const file = path.join(root, '.oxlyc/scene-blocking.json')
    const legacy = JSON.parse(fs.readFileSync(file, 'utf8'))
    delete legacy.colors
    fs.writeFileSync(file, JSON.stringify(legacy))
    const scene = inspectSceneBlocking(root, { projectId, sceneId })
    expect(scene.readyA).toBe(true)
    expect(scene.readyB).toBe(false)
    expect(scene.colors?.[actor.id]).toEqual(blockingActorColor(actor.id))
    expect(scene.colors?.[close]).not.toEqual(blockingActorColor(close))
  })

  it('marks just the rewritten scene stale and requires an explicit new layout or manual adoption', () => {
    const script = 'SCENE 01 · 门厅\n蓝色人物站在门口。\nSCENE 02 · 走廊\n人物沿通道向前。'
    const doc = { importedScript: script, library: { scenes: [] } }
    writeDramaDocument(root, projectId, 0, doc)
    const catalog = blockingScriptCatalog(root, projectId, {})
    if (catalog.status !== 'ready') throw new Error('expected script')
    expect(catalog.scenes).toHaveLength(2)
    for (const scene of catalog.scenes) save({ sceneId: scene.sceneId, patch: { source: { revision: scene.sourceRevision } }, images: { A: png } })
    const [first, second] = catalog.scenes
    writeDramaDocument(root, projectId, 1, { ...doc, importedScript: script.replace('站在门口', '跨过天桥') })
    expect(inspectSceneBlocking(root, { projectId, sceneId: second.sceneId }).readyA).toBe(true)
    const changed = inspectSceneBlocking(root, { projectId, sceneId: first.sceneId })
    expect(changed.readyA).toBe(false)
    expect(changed.sourceIssue).toContain('剧本已修改')
    expect(changed.currentSourceRevision).not.toBe(first.sourceRevision)
    expect(() => save({ sceneId: first.sceneId, expectedRevision: 1, images: { A: png } })).toThrow('核对')
    expect(save({ sceneId: first.sceneId, expectedRevision: 1, patch: {
      source: { revision: changed.currentSourceRevision! }, A: { description: '已按新动作调整' },
    } }).readyA).toBe(false)
    expect(save({ sceneId: first.sceneId, expectedRevision: 2, images: { A: png } }).readyA).toBe(true)
  })

  it('adopts only localized results for the bound scene and refuses to replace a newer edit', async () => {
    const file = path.join(root, 'render.png')
    fs.writeFileSync(file, Buffer.from(png.split(',')[1], 'base64'))
    media.resolve.mockReturnValue(file)
    media.cached.mockReturnValue(null)
    save({ patch: { canvasId: 'canvas1', A: { description: '原站位' } } })
    const q = { projectId, sceneId, canvasId: 'canvas1', expectedRevision: 1, slot: 'A' as const, url: 'oxlyc-local://asset/one/render.png' }
    const adopted = await adoptSceneBlockingImage(root, q)
    expect(adopted.readyA).toBe(true)
    expect(adopted.record?.revision).toBe(2)
    expect(await adoptSceneBlockingImage(root, q)).toEqual(adopted)
    save({ expectedRevision: 2, patch: { A: { description: '新站位' } } })
    await expect(adoptSceneBlockingImage(root, q)).rejects.toThrow('已更新')
    await expect(adoptSceneBlockingImage(root, { ...q, sceneId: 'other' })).rejects.toThrow('不匹配')
    await expect(adoptSceneBlockingImage(root, { ...q, url: file })).rejects.toThrow('归档')
    await expect(adoptSceneBlockingImage(root, { ...q, url: 'https://test/uncached' })).rejects.toThrow('归档')
    media.cached.mockReturnValue(file)
    expect((await adoptSceneBlockingImage(root, { ...q, expectedRevision: 3, url: 'https://test/cached' })).readyA).toBe(true)
  })
})
