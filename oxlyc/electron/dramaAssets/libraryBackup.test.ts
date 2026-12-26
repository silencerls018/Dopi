import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { buildDramaBackup, restoreDramaBackup } from './libraryBackup'
import { readDramaDocument, saveDramaImage, writeDramaDocument } from './libraryStore'
import { dramaTurnaroundBase, effectiveDramaImage, type DramaImageVersions } from '../shared/drama/imageVersions'
import { removeDramaCandidate } from '../../src/workbench/dramaAssets/candidateReviewDraft'
import { demoteDramaAsset } from '../../src/workbench/dramaAssets/demoteDramaAsset'
import { removeLibraryAssets } from '../../src/workbench/dramaAssets/removeLibraryAssets'
import type { LibraryDocument } from '../../src/workbench/dramaAssets/librarySession'
import { readDramaVideoAssets } from './videoAssetDirectory'
import { addManualAsset } from '../shared/drama/sceneSupplements'
import { importDramaMasterTable } from '../shared/drama/model'
import { chooseStudioText } from '../shared/drama/studioPrompt'
import { builtInDramaPalettes } from '../shared/drama/palette'

let root: string, source: string, target: string
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'drama-backup-'))
  source = path.join(root, 'original')
  target = path.join(root, 'restored')
  fs.mkdirSync(source); fs.mkdirSync(target)
})
afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

it('恢复全剧与局部配色、锁定依据、自定义纯文本和空白 Skill 选择，不依赖原电脑所装 Skill', () => {
  const { library } = addManualAsset({ version: 1, title: '城市', assets: [], scenes: [] },
    { category: 'character', name: 'Elena Ross' }, [], '原卡')
  library.visualProfile = { fields: { era: { value: '现代', source: 'manual', locked: true } }, palette: builtInDramaPalettes[0] }
  const asset = library.assets[0]
  asset.visualProfile = { palette: builtInDramaPalettes[1] }
  asset.studio = chooseStudioText(undefined, '', 'user', { state: '', skill: 'user', label: '用户规则',
    structured: false, text: 'Only the exact subject.', negative: 'duplicate' })
  asset.studio = chooseStudioText(asset.studio, '', '')
  writeDramaDocument(source, 'old-project', 0, { version: 1, layout: {}, library, generation: {} })
  restoreDramaBackup(target, 'new-project', buildDramaBackup(source, 'old-project'))
  const loaded = readDramaDocument(target, 'new-project').document as LibraryDocument
  expect(loaded.library.visualProfile).toEqual(library.visualProfile)
  expect(loaded.library.assets[0].visualProfile).toEqual(asset.visualProfile)
  expect(loaded.library.assets[0].studio).toEqual(asset.studio)
})

it('keeps user-entered scenes, their assignments and private production notes through backup and later script import', () => {
  const typed = { id: '2-3', name: '雨夜' }
  const base = addManualAsset({ version: 1, title: '剧名', assets: [], scenes: [] },
    { category: 'scene', name: '车站' }, [typed.id], '', [typed])
  const library = { ...base.library, assets: base.library.assets.map(a => ({ ...a, productionNote: '留意站台号码' })) }
  writeDramaDocument(source, 'old-project', 0, { version: 1, layout: {}, library, generation: {} })
  restoreDramaBackup(target, 'new-project', buildDramaBackup(source, 'old-project'))
  const loaded = readDramaDocument(target, 'new-project').document as LibraryDocument
  expect(loaded.library.scenes).toEqual([{ ...typed, fragments: [], manual: true }])
  expect(loaded.library.supplements).toEqual(library.supplements)
  const imported = importDramaMasterTable({ assets: { 人物资产: [], 场景资产: [], 道具资产: [] }, roles: [], rows: [] }, loaded.library)
  expect(imported.assets).toMatchObject([{ productionNote: '留意站台号码', prompt: '', usages: [{ sceneId: '2-3' }] }])
})

it('backs up an unassigned manual card with its named original and keeps it after script import in another project', () => {
  const { image } = fixture()
  const { library, assetId } = addManualAsset({ version: 1, title: '剧名', assets: [], scenes: [] },
    { category: 'character', name: '林岚' }, [], '车站月台')
  writeDramaDocument(source, 'old-project', 1, { version: 1, layout: {}, library,
    generation: { [assetId]: { status: 'ready', selected: image, history: [image] } } })
  const archive = buildDramaBackup(source, 'old-project')
  expect(Object.keys(unzipSync(archive))).toContain('media/林岚.png')
  restoreDramaBackup(target, 'new-project', archive)
  const doc = readDramaDocument(target, 'new-project').document as LibraryDocument
  expect(doc.generation[assetId].selected).toMatchObject({ projectId: 'new-project', mediaKey: image.mediaKey })
  const loaded = importDramaMasterTable({ assets: { 人物资产: [], 场景资产: [], 道具资产: [] }, roles: [], rows: [] }, doc.library)
  expect(loaded.assets).toMatchObject([{ id: assetId, prompt: '车站月台', archived: false, usages: [] }])
})

function fixture() {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j8l8AAAAASUVORK5CYII=', 'base64')
  const image = saveDramaImage(source, 'old-project', '定稿', png)
  const other = saveDramaImage(source, 'old-project', '参考', Buffer.concat([png, Buffer.from('candidate')]))
  const asset = { id: 'a1', canonicalName: 'A', name: '主角', category: 'character', prompt: '手改', sourcePrompt: '原提示',
    sourceName: '原名', referenceAliases: ['青年时期的主角'], subject: 'A', subjectId: 'role:A', variant: '', scope: 'E1', isLead: true, archived: false,
    states: [], dependencies: [{ sourceName: '外部图', sourceId: null, editPrompt: '换衣', editKind: 'wardrobe' }], usages: [],
    writingProfile: { mode: 'external', source: '服装规则', fingerprint: 'abc', promptSkillId: 'local:look' } }
  const skillWriting = { prompt: '已保存的服装词', negativePrompt: '围巾', profile: asset.writingProfile, promptSkillId: 'local:look' }
  const builtinWriting = { prompt: '已保存的内置服装词', profile: { mode: 'builtin', source: '内置规则', fingerprint: 'def', promptSkillId: '' }, promptSkillId: '' }
  const doc = { version: 1, library: { version: 1, title: '剧名', scenes: [], assets: [asset], todos: ['确认道具'], identityRules: [] },
    preparedImageWriting: { a1: skillWriting }, preparedImageWritingBySkill: { a1: { 'local:look': skillWriting, '': builtinWriting } },
    generation: { a1: { status: 'running', selected: image, provisional: other, history: [image, other], externalReferences: { '外部图': other },
      editedPrompts: { [image.mediaKey]: { prompt: '下次穿白色外套', negativePrompt: '围巾' } },
      writingByImage: { [image.mediaKey]: { prompt: '这张图生成时的服装', negativePrompt: '本次覆盖', skillNegativePrompt: '原词',
        profile: { mode: 'asset', source: '本次手动编辑', fingerprint: '' }, editedFrom: asset.writingProfile, verbatimPromptFields: true } },
      query: { taskId: 'private-vendor-task' }, pendingUrl: 'private-vendor-result', error: 'private-vendor-error' } },
    imagePromptLanguage: 'zh', reportNodeRemoved: true, layout: { a1: { x: 17, y: -3 }, 'report:master': { x: 87, y: 56 } } }
  writeDramaDocument(source, 'old-project', 0, doc)
  return { image, other, doc, archive: buildDramaBackup(source, 'old-project') }
}

it('preserves editable wardrobe drafts, explicit clears and script context separately from saved Skill output', () => {
  const { doc } = fixture()
  const asset = doc.library.assets[0]
  const cast = [{ key: 'A', name: '主角', type: '主角', intro: '刚结束庭审', occupation: '律师' }]
  const outfitSuggestions = ['白衬衫配灰色长裤', '藏青色西装套裙']
  const library = { ...doc.library, cast, assets: [{ ...asset, outfitSuggestions }] }
  const generationTextDrafts = { a1: {
    subjectId: asset.subjectId, direction: '换上浅灰色外套，穿高跟鞋。', directionNeedsBase: true, selection: '',
    outfitPhotoNotes: { red: '保留鞋子', blue: '' },
    assetPrompt: { text: '', source: asset.prompt },
    versions: { 'portrait.png': { source: '图上原文', prompt: '改为深灰色长裤', negativePrompt: '' } },
    savedPrompts: {
      [JSON.stringify(['a1', 'skill', 'local:look'])]: {
        signature: '原服装词', active: 'zh', versions: {
          zh: { prompt: '白衬衫配灰色长裤', negativePrompt: '' },
          en: { prompt: '', negativePrompt: 'scarf' },
        },
      },
      [JSON.stringify(['a1', 'skill', ''])]: { signature: '原内置词', active: 'en', versions: {} },
    },
  } }
  writeDramaDocument(source, 'old-project', 1, { ...doc, library, generationTextDrafts })
  restoreDramaBackup(target, 'new-project', buildDramaBackup(source, 'old-project'))
  const restored = readDramaDocument(target, 'new-project').document as LibraryDocument
  expect(restored.generationTextDrafts).toEqual(generationTextDrafts)
  expect(restored.library.cast).toEqual(cast)
  expect(restored.library.assets[0]).toMatchObject({ prompt: asset.prompt, outfitSuggestions })
  expect(restored.preparedImageWritingBySkill).toEqual(doc.preparedImageWritingBySkill)
})

it('keeps a removed card and its original image separate from its surviving manual state on restore', () => {
  const { image } = fixture()
  const doc = readDramaDocument(source, 'old-project').document as LibraryDocument
  const variant = '战损（轻伤）'
  const created = addManualAsset(doc.library, { category: 'character', name: '主角（' + variant + '）',
    lookOfId: 'a1', lookKind: 'state', variant }, [], '战斗结束后')
  doc.generation.a1 = { selected: image, history: [image], status: 'ready' }
  const erased = removeLibraryAssets({ ...doc, library: created.library }, ['a1'])
  writeDramaDocument(source, 'old-project', 1, erased)
  restoreDramaBackup(target, 'new-project', buildDramaBackup(source, 'old-project'))
  const loaded = readDramaDocument(target, 'new-project').document as LibraryDocument
  expect(loaded.library.assets[0]).toMatchObject({ userDeleted: true, archived: true })
  expect(loaded.generation.a1.selected).toMatchObject({ projectId: 'new-project', mediaKey: image.mediaKey })
  expect(loaded.library.supplements).toEqual(created.library.supplements)
  expect(readDramaVideoAssets(target, 'new-project').map(item => item.id)).toEqual([created.assetId])
})

it('restores a demoted single candidate as numbered media without assigning it to the base card', () => {
  const { image } = fixture()
  const doc = readDramaDocument(source, 'old-project').document as LibraryDocument
  doc.generation.a1 = { selected: image, history: [], status: 'ready' }
  writeDramaDocument(source, 'old-project', 1, demoteDramaAsset(doc, 'old-project', 'a1', image.url))
  restoreDramaBackup(target, 'new-project', buildDramaBackup(source, 'old-project'))
  const rows = readDramaVideoAssets(target, 'new-project')
  expect(rows.find(row => row.id === 'a1')).toMatchObject({ finalDemoted: true })
  expect(rows.find(row => row.id === 'a1')?.imageUrl).toBeUndefined()
  expect(rows.find(row => row.sourceAssetId === 'a1')?.imageUrl).toContain('oxlyc-local://asset/new-project/')
})

it('keeps a removed candidate out of the reopened library and video directory while retaining shared original bytes', () => {
  const { image, other } = fixture()
  const loaded = readDramaDocument(source, 'old-project')
  const doc = loaded.document as LibraryDocument
  doc.generation.a1.status = 'ready'
  const bytes = fs.readFileSync(path.join(source, other.mediaKey))
  const change = removeDramaCandidate(doc, 'old-project', 'a1', other)
  expect(writeDramaDocument(source, 'old-project', loaded.revision, change)).toMatchObject({ ok: true })
  const reopened = readDramaDocument(source, 'old-project').document as LibraryDocument
  expect(reopened.generation.a1.history).toEqual([image])
  expect(reopened.generation.a1.provisional).toBeUndefined()
  expect(readDramaVideoAssets(source, 'old-project').map(row => row.imageUrl)).toEqual([image.url])
  expect(fs.readFileSync(path.join(source, other.mediaKey))).toEqual(bytes)
  restoreDramaBackup(target, 'new-project', buildDramaBackup(source, 'old-project'))
  const restored = readDramaDocument(target, 'new-project').document as LibraryDocument
  expect(restored.generation.a1.history.map(item => item.mediaKey)).toEqual([image.mediaKey])
  expect(restored.generation.a1.externalReferences?.['外部图']).toMatchObject({ projectId: 'new-project', mediaKey: other.mediaKey })
  expect(fs.readFileSync(path.join(target, other.mediaKey))).toEqual(bytes)
})

it('restores the document, history and external references into another project without old job state', () => {
  const { image, other, doc, archive } = fixture()
  const entries = unzipSync(archive)
  expect(Object.keys(entries)).toHaveLength(3)
  expect(Object.keys(entries).sort()).toEqual(['manifest.json', 'media/主角-1.png', 'media/主角.png'])
  expect(JSON.parse(strFromU8(entries['manifest.json']))).toMatchObject({ version: 2,
    mediaFiles: { [image.mediaKey]: '主角-1.png', [other.mediaKey]: '主角.png' } })
  expect(strFromU8(entries['manifest.json'])).not.toMatch(/old-project|private-vendor/)
  expect(restoreDramaBackup(target, 'new-project', archive)).toBe(1)
  const restored = readDramaDocument(target, 'new-project').document!
  expect(restored.library).toEqual(doc.library)
  expect(readDramaVideoAssets(target, 'new-project').find(asset => asset.id === 'a1')?.aliases).toContain('青年时期的主角')
  expect(restored.layout).toEqual(doc.layout)
  expect(restored.preparedImageWriting).toEqual(doc.preparedImageWriting)
  expect(restored.preparedImageWritingBySkill).toEqual(doc.preparedImageWritingBySkill)
  expect(restored.reportNodeRemoved).toBe(true)
  expect(restored.imagePromptLanguage).toBe('zh')
  expect(restored.generation).toMatchObject({ a1: { selected: { projectId: 'new-project', url: image.url.replace('old-project', 'new-project') },
    provisional: { projectId: 'new-project', mediaKey: other.mediaKey },
    writingByImage: doc.generation.a1.writingByImage,
    editedPrompts: doc.generation.a1.editedPrompts,
    status: 'ready', history: [{ mediaKey: image.mediaKey }, { mediaKey: other.mediaKey }], externalReferences: { '外部图': { projectId: 'new-project' } } } })
  expect(fs.readFileSync(path.join(target, other.mediaKey))).toEqual(fs.readFileSync(path.join(source, other.mediaKey)))
  expect(() => restoreDramaBackup(target, 'new-project', archive)).toThrow(/空资产库/)
})

it('preserves confirmed supplements, relationship directions and their script across a project backup', () => {
  const { doc } = fixture()
  const scene = { id: '01', name: '登车', fragments: [] }
  const usage = { sceneId: scene.id, sceneName: scene.name, fragment: '', roleKey: 'A', roleName: '主角', fit: '', state: '' }
  const asset = { ...doc.library.assets[0], usages: [usage] }
  const supplements = [{ assetId: asset.id, sceneId: scene.id, name: asset.canonicalName, category: asset.category, quote: '车门打开。' }]
  const cast = [{ key: 'A', name: '主角', type: '主角' }, { key: 'B', name: '周叔', type: '配角' }]
  const characterRelations = [{ from: 'B', to: 'A', label: '递票', direction: 'directed', sceneId: scene.id, quote: '周叔递来车票。' }]
  const importedScript = 'SC01 登车\n车门打开。周叔递来车票。'
  const library = { ...doc.library, scenes: [scene], assets: [asset], supplements, cast, characterRelations }
  writeDramaDocument(source, 'old-project', 1, { ...doc, importedScript, library })
  restoreDramaBackup(target, 'new-project', buildDramaBackup(source, 'old-project'))
  expect(readDramaDocument(target, 'new-project').document).toMatchObject({ importedScript, library })
})

it('restores an HTML-only library with its original report and removed node position', () => {
  const document = {
    version: 1,
    library: { version: 1, title: '全场次总表', scenes: [], assets: [] },
    generation: {},
    layout: { 'report:master': { x: 72, y: 56 } },
    reportNodeRemoved: true,
    referenceHtml: { name: '全场次总表.html', html: '<h1>全场次总表</h1>' },
  }
  writeDramaDocument(source, 'source', 0, document)
  restoreDramaBackup(target, 'target', buildDramaBackup(source, 'source'))
  expect(readDramaDocument(target, 'target').document).toEqual(document)
})

it.each([undefined, 'outfit'])('restores an uploaded one-run reference (role %s) without adding it to the wardrobe result history', role => {
  const { doc, image, other } = fixture()
  const sourcesByImage = { [image.mediaKey]: [{ sourceId: null, sourceName: '本地参考', mediaKey: other.mediaKey, pinned: true, ...(role && { role }) }] }
  writeDramaDocument(source, 'old-project', 1, { ...doc, generation: { a1: { selected: image, history: [image], sourcesByImage } } })
  const archive = buildDramaBackup(source, 'old-project')
  const files = unzipSync(archive)
  expect(Object.keys(files)).toContain('media/主角 · ' + (role ? '服装参考图' : '参考图') + ' · 本地参考.png')
  restoreDramaBackup(target, 'new-project', archive)
  expect(readDramaDocument(target, 'new-project').document?.generation).toMatchObject({ a1: { sourcesByImage, history: [{ mediaKey: image.mediaKey }] } })
  expect(fs.readFileSync(path.join(target, other.mediaKey))).toEqual(fs.readFileSync(path.join(source, other.mediaKey)))
})

it('restores the approved sheet and original source in the new project even if only the provenance map mentions the source', () => {
  const { doc, image: sheet, other: sourceImage } = fixture()
  writeDramaDocument(source, 'old-project', 1, { ...doc, generation: { a1: {
    selected: sheet, history: [sheet], turnaroundSources: { [sheet.mediaKey]: sourceImage.mediaKey },
  } } })
  const archive = buildDramaBackup(source, 'old-project')
  expect(Object.keys(unzipSync(archive))).toContain('media/主角 · 三视图底图.png')
  restoreDramaBackup(target, 'new-project', archive)
  const restored = readDramaDocument(target, 'new-project').document!.generation as Record<string, DramaImageVersions>
  expect(effectiveDramaImage(restored.a1)).toMatchObject({ projectId: 'new-project', mediaKey: sheet.mediaKey })
  expect(dramaTurnaroundBase(restored.a1)).toMatchObject({ projectId: 'new-project', mediaKey: sourceImage.mediaKey })
  expect(fs.readFileSync(path.join(target, sourceImage.mediaKey))).toEqual(fs.readFileSync(path.join(source, sourceImage.mediaKey)))
})

it('rejects a foreign path, altered image bytes or a compressed replacement without creating target data', () => {
  const { image, archive } = fixture()
  const entries = unzipSync(archive)
  const filename = 'media/' + JSON.parse(strFromU8(entries['manifest.json'])).mediaFiles[image.mediaKey]
  for (const damaged of [
    zipSync({ ...entries, '../other.txt': strToU8('x') }, { level: 0 }),
    zipSync({ ...entries, [filename]: strToU8('broken') }, { level: 0 }),
    zipSync(entries, { level: 8 }),
  ]) {
    expect(() => restoreDramaBackup(target, 'P', damaged)).toThrow()
    expect(fs.readdirSync(target)).toEqual([])
  }
})

it('restores a version 1 archive with hashed media entries and no filename index', () => {
  const { image, other, archive } = fixture()
  const current = unzipSync(archive)
  const manifest = JSON.parse(strFromU8(current['manifest.json']))
  const legacy = Object.fromEntries([image, other].map(ref =>
    ['media/' + path.basename(ref.mediaKey), current['media/' + manifest.mediaFiles[ref.mediaKey]]]))
  legacy['manifest.json'] = strToU8(JSON.stringify({ format: manifest.format, version: 1, document: manifest.document }))
  expect(restoreDramaBackup(target, 'new-project', zipSync(legacy, { level: 0 }))).toBe(1)
  expect(fs.readFileSync(path.join(target, image.mediaKey))).toEqual(fs.readFileSync(path.join(source, image.mediaKey)))
})

it('deduplicates shared bytes and preserves independently named owners and portable colliding names', () => {
  const { image, other, doc } = fixture()
  const prototype = doc.library.assets[0]
  const assets = ['a', 'b', 'c', 'd'].map((id, i) => ({ ...prototype, id, name: ['A/甲', 'B乙', 'A:甲', 'CON'][i] }))
  const aux = saveDramaImage(source, 'old-project', '第三张', Buffer.concat([fs.readFileSync(path.join(source, image.mediaKey)), Buffer.from('3')]))
  const generation = Object.fromEntries([image, image, other, aux].map((img, i) => [assets[i].id, { selected: img, history: [img] }]))
  writeDramaDocument(source, 'old-project', 1, { ...doc, library: { ...doc.library, assets }, generation })
  const archive = buildDramaBackup(source, 'old-project')
  const entries = unzipSync(archive)
  const { mediaFiles } = JSON.parse(strFromU8(entries['manifest.json']))
  expect(Object.keys(entries)).toHaveLength(4)
  expect(mediaFiles[image.mediaKey]).toBe('A 甲.png')
  expect(mediaFiles[other.mediaKey]).toMatch(/^A 甲 - [a-f0-9]{8}\.png$/)
  expect(mediaFiles[aux.mediaKey]).toBe('_CON.png')
  restoreDramaBackup(target, 'restored', archive)
  const restored = readDramaDocument(target, 'restored').document as LibraryDocument
  expect(restored.library.assets.map(a => a.name)).toEqual(['A/甲', 'B乙', 'A:甲', 'CON'])
  expect(restored.generation.a.selected?.mediaKey).toBe(restored.generation.b.selected?.mediaKey)
  expect(restored.generation.c.selected?.mediaKey).toBe(other.mediaKey)
})

it('rejects unsafe or ambiguous filename maps before writing any restored project data', () => {
  const { image, other, archive } = fixture()
  const entries = unzipSync(archive)
  const manifest = JSON.parse(strFromU8(entries['manifest.json']))
  const valid = manifest.mediaFiles
  for (const mapping of [
    undefined, [], {}, { ...valid, unrelated: 'x.png' },
    { ...valid, [image.mediaKey]: '../原图.png' }, { ...valid, [image.mediaKey]: 'CON.png' },
    { ...valid, [image.mediaKey]: valid[other.mediaKey] },
    { ...valid, [image.mediaKey]: valid[other.mediaKey], [other.mediaKey]: valid[image.mediaKey] },
    { ...valid, [image.mediaKey]: '错误扩展名.jpg' },
  ]) {
    const broken = { ...entries, 'manifest.json': strToU8(JSON.stringify({ ...manifest, mediaFiles: mapping })) }
    expect(() => restoreDramaBackup(target, 'restored', zipSync(broken, { level: 0 }))).toThrow()
    expect(fs.readdirSync(target)).toEqual([])
  }
  const { ['media/' + valid[image.mediaKey]]: imageBytes, ...rest } = entries
  for (const unsafe of ['../escape.png', '深层/图.png', '深层\\图.png', 'NUL.png', '替换格式.jpg']) {
    const mapping = { ...valid, [image.mediaKey]: unsafe }
    const broken = { ...rest, ['media/' + unsafe]: imageBytes,
      'manifest.json': strToU8(JSON.stringify({ ...manifest, mediaFiles: mapping })) }
    expect(() => restoreDramaBackup(target, 'restored', zipSync(broken, { level: 0 }))).toThrow()
    expect(fs.readdirSync(target)).toEqual([])
  }
})
