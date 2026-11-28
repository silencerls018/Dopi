import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { buildDramaBackup, restoreDramaBackup } from './libraryBackup'
import { readDramaDocument, saveDramaImage, writeDramaDocument } from './libraryStore'
import { dramaTurnaroundBase, effectiveDramaImage, type DramaImageVersions } from '../shared/drama/imageVersions'

let root: string, source: string, target: string
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'drama-backup-'))
  source = path.join(root, 'original')
  target = path.join(root, 'restored')
  fs.mkdirSync(source); fs.mkdirSync(target)
})
afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

function fixture() {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j8l8AAAAASUVORK5CYII=', 'base64')
  const image = saveDramaImage(source, 'old-project', '定稿', png)
  const other = saveDramaImage(source, 'old-project', '参考', Buffer.concat([png, Buffer.from('candidate')]))
  const asset = { id: 'a1', canonicalName: 'A', name: '主角', category: 'character', prompt: '手改', sourcePrompt: '原提示',
    sourceName: '原名', subject: 'A', subjectId: 'role:A', variant: '', scope: 'E1', isLead: true, archived: false,
    states: [], dependencies: [{ sourceName: '外部图', sourceId: null, editPrompt: '换衣', editKind: 'wardrobe' }], usages: [] }
  const doc = { version: 1, library: { version: 1, title: '剧名', scenes: [], assets: [asset], todos: ['确认道具'], identityRules: [] },
    generation: { a1: { status: 'running', selected: image, provisional: other, history: [image, other], externalReferences: { '外部图': other },
      editedPrompts: { [image.mediaKey]: { prompt: '下次穿白色外套', negativePrompt: '围巾' } },
      writingByImage: { [image.mediaKey]: { prompt: '这张图生成时的服装', negativePrompt: '本次覆盖', skillNegativePrompt: '原词',
        profile: { mode: 'external', source: '写词规则', fingerprint: 'abc' } } },
      query: { taskId: 'private-vendor-task' }, pendingUrl: 'private-vendor-result', error: 'private-vendor-error' } },
    imagePromptLanguage: 'zh', reportNodeRemoved: true, layout: { a1: { x: 17, y: -3 }, 'report:master': { x: 87, y: 56 } } }
  writeDramaDocument(source, 'old-project', 0, doc)
  return { image, other, doc, archive: buildDramaBackup(source, 'old-project') }
}

it('restores the document, history and external references into another project without old job state', () => {
  const { image, other, doc, archive } = fixture()
  const entries = unzipSync(archive)
  expect(Object.keys(entries)).toHaveLength(3)
  expect(strFromU8(entries['manifest.json'])).not.toMatch(/old-project|private-vendor/)
  expect(restoreDramaBackup(target, 'new-project', archive)).toBe(1)
  const restored = readDramaDocument(target, 'new-project').document!
  expect(restored.library).toEqual(doc.library)
  expect(restored.layout).toEqual(doc.layout)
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

it('preserves confirmed supplements and their script across a project backup', () => {
  const { doc } = fixture()
  const scene = { id: '01', name: '登车', fragments: [] }
  const usage = { sceneId: scene.id, sceneName: scene.name, fragment: '', roleKey: 'A', roleName: '主角', fit: '', state: '' }
  const asset = { ...doc.library.assets[0], usages: [usage] }
  const supplements = [{ assetId: asset.id, sceneId: scene.id, name: asset.canonicalName, category: asset.category, quote: '车门打开。' }]
  const importedScript = 'SC01 登车\n车门打开。'
  const library = { ...doc.library, scenes: [scene], assets: [asset], supplements }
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
  restoreDramaBackup(target, 'new-project', buildDramaBackup(source, 'old-project'))
  expect(readDramaDocument(target, 'new-project').document?.generation).toMatchObject({ a1: { sourcesByImage, history: [{ mediaKey: image.mediaKey }] } })
  expect(fs.readFileSync(path.join(target, other.mediaKey))).toEqual(fs.readFileSync(path.join(source, other.mediaKey)))
})

it('restores the approved sheet and original source in the new project even if only the provenance map mentions the source', () => {
  const { doc, image: sheet, other: sourceImage } = fixture()
  writeDramaDocument(source, 'old-project', 1, { ...doc, generation: { a1: {
    selected: sheet, history: [sheet], turnaroundSources: { [sheet.mediaKey]: sourceImage.mediaKey },
  } } })
  restoreDramaBackup(target, 'new-project', buildDramaBackup(source, 'old-project'))
  const restored = readDramaDocument(target, 'new-project').document!.generation as Record<string, DramaImageVersions>
  expect(effectiveDramaImage(restored.a1)).toMatchObject({ projectId: 'new-project', mediaKey: sheet.mediaKey })
  expect(dramaTurnaroundBase(restored.a1)).toMatchObject({ projectId: 'new-project', mediaKey: sourceImage.mediaKey })
  expect(fs.readFileSync(path.join(target, sourceImage.mediaKey))).toEqual(fs.readFileSync(path.join(source, sourceImage.mediaKey)))
})

it('rejects a foreign path, altered image bytes or a compressed replacement without creating target data', () => {
  const { image, archive } = fixture()
  const entries = unzipSync(archive)
  const filename = 'media/' + path.basename(image.mediaKey)
  for (const damaged of [
    zipSync({ ...entries, '../other.txt': strToU8('x') }, { level: 0 }),
    zipSync({ ...entries, [filename]: strToU8('broken') }, { level: 0 }),
    zipSync(entries, { level: 8 }),
  ]) {
    expect(() => restoreDramaBackup(target, 'P', damaged)).toThrow()
    expect(fs.readdirSync(target)).toEqual([])
  }
})
