import { promises as fs } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { strFromU8, unzipSync } from 'fflate'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { localAssetUrl, stableAssetId } from '../assets/assetPaths'
import { indexMedia, resolveMediaPath } from '../assets/managedMedia'
import { importProjectArchive } from '../workspace/projectTransfer'
import { validPackageSelection } from '../shared/projectPackage'
import { planProjectPackage, saveProjectPackage } from './projectPackage'

let base: string, root: string, zip: string
const id = 'studio-one'
const url = (relative: string) => localAssetUrl(id, relative)
const key = '.oxlyc/media/picture.png'
const picture = '素材/角色/人物 1.png'
const clip = '成果/场次/视频/镜头.mov'
const prior = 'assets/generated/before.jpg'
const extra = '素材/未分类/unused.wav'
const other = '旧场次/images/another.jpg'
const ref = 'assets/imported/ref.webp'
const snapshot = { nodes: [
  { id: 'one', kind: 'image', categoryId: 'cast', prompt: '保留提示词', result: {
    url: url(key), assetId: stableAssetId(id, key), raw: 'PRIVATE', providerUrl: 'https://example.org/PRIVATE',
  }, history: [{ url: url(prior) }], meta: { api_key: 'PRIVATE', visualTag: 'character' } },
  { id: 'two', kind: 'video', categoryId: 'shots', references: [url(key), url(ref)], result: { url: url(clip) } },
], groups: [], edges: [{ source: 'one', target: 'two' }] }
const second = { nodes: [{ id: 'three', prompt: 'OTHER', result: { url: url(other) } }] }
const record = {
  id, name: '项目', version: 2, createdAt: 3, updatedAt: 4, lastKnownRootPath: 'PRIVATE',
  payload: {
    generationCanvas: second, activeGenerationCanvasId: 'a',
    generationCanvases: [{ id: 'b', name: '旧场次', sceneSummary: 'OTHER', snapshot: second },
      { id: 'a', name: '场次', sceneSummary: '主角重返车站', snapshot }]
      .map(item => ({ ...item, createdAt: 1, updatedAt: 2 })),
    categories: [{ id: 'cast' }], timeline: { title: 'OTHER' }, messages: ['PRIVATE'],
  },
}
async function write(relative: string, content: unknown) {
  const file = path.join(root, relative)
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(file, typeof content === 'string' ? content : JSON.stringify(content))
}

beforeEach(async () => {
  base = await fs.mkdtemp(path.join(os.tmpdir(), 'dopi-package-'))
  root = path.join(base, 'workspace')
  zip = path.join(base, 'example.zip')
  await write('.oxlyc/project.json', record)
  await write('.oxlyc/media-layout.json', { version: 1, extra: 'PRIVATE' })
  await write('旧场次/.oxlyc-scene.json', {})
  for (const file of [picture, clip, prior, other, extra, ref]) await write(file, 'abc')
  await write(picture + '.meta', { mediaKey: key, originalUrl: 'PRIVATE', visualTag: 'character' })
  indexMedia(root, key, path.join(root, picture))
  for (const file of ['.oxlyc/hermes-bots-native/bot/.env', '.oxlyc/conversations.json', '.oxlyc/project.backup.json',
    '.oxlyc/cache/poster.jpg', 'other/else.jpg', 'shot.jpg', 'assets/.hidden/secret.png', 'assets/.env', 'assets/config.json']) {
    await write(file, 'PRIVATE')
  }
})
afterEach(() => fs.rm(base, { recursive: true, force: true, maxRetries: 4 }))

for (const scope of ['canvas', 'project'] as const) for (const mode of ['media', 'edit'] as const) {
  it('packages ' + scope + '/' + mode + ' with deduplicated category assets and no runtime data', async () => {
    const plan = await planProjectPackage(root, id)
    const summary = plan.preview[scope]
    const wanted = [picture, clip, ref, ...(scope === 'project' ? [other, prior, extra] : [])].sort()
    expect(plan.preview.canvasName).toBe('场次')
    expect(summary).toMatchObject({ files: wanted, bytes: 3 * wanted.length, count: wanted.length, unavailable: 0 })
    await saveProjectPackage(plan, { scope, mode, stamp: summary.stamp }, zip)
    const contents = unzipSync(await fs.readFile(zip))
    const all = Object.values(contents).map(data => strFromU8(data)).join('')
    expect(all).not.toContain('PRIVATE')
    expect(await fs.readFile(path.join(root, '.oxlyc/project.json'), 'utf8')).toBe(JSON.stringify(record))
    if (mode === 'media') {
      expect(Object.keys(contents).sort()).toEqual(wanted)
      return
    }
    if (scope === 'canvas') expect(all).not.toContain('OTHER')
    const deps = { settingsRoot: path.join(base, 'settings'), defaultProjectsRoot: path.join(base, 'recipient') }
    const copy = await importProjectArchive(zip, deps, async () => false)
    expect(copy!.id).not.toEqual(id)
    const payload = copy!.payload as typeof record.payload
    expect(payload.generationCanvases.length).toBe(scope === 'canvas' ? 1 : 2)
    expect(payload.generationCanvases.find(scene => scene.id === 'a')?.sceneSummary).toBe('主角重返车站')
    const node = (payload.generationCanvas as unknown as typeof snapshot).nodes[0]
    expect(node.result).toMatchObject({ url: localAssetUrl(copy!.id, key), assetId: stableAssetId(copy!.id, key) })
    expect(node.prompt).toBe('保留提示词')
    expect(!!node.history).toBe(scope === 'project')
    expect(await fs.readFile(resolveMediaPath(copy!.lastKnownRootPath!, key), 'utf8')).toBe('abc')
  })
}

it('requires a fresh selection after the reviewed list changes and never overwrites on failure', async () => {
  const first = await planProjectPackage(root, id)
  const selection = { scope: 'canvas', mode: 'media', stamp: first.preview.canvas.stamp } as const
  expect(validPackageSelection(undefined)).toBe(false)
  expect(validPackageSelection({ ...selection, scope: 'all' })).toBe(false)
  expect(validPackageSelection(selection)).toBe(true)
  await fs.writeFile(zip, 'saved')
  await write(ref, 'changed')
  await expect(saveProjectPackage(await planProjectPackage(root, id), selection, zip)).rejects.toThrow()
  await expect(saveProjectPackage(first, selection, zip)).rejects.toThrow()
  expect(await fs.readFile(zip, 'utf8')).toBe('saved')
})

it('reports missing, foreign and hidden references without reading them, supports a single current canvas', async () => {
  await fs.unlink(path.join(root, '.oxlyc/project.json'))
  const references = [url('assets/missing.jpg'), localAssetUrl('another', ref), url('.oxlyc/hermes-bots-native/bot/.env')]
  await write('project.json', { id, name: 'old', version: 1, generationCanvas: { nodes: [{ references }] } })
  await expect(planProjectPackage(root, id)).rejects.toThrow()
  await write('.oxlyc/project.json', { ...record, payload: { generationCanvas: { nodes: [{ references }] } } })
  const plan = await planProjectPackage(root, id)
  expect(plan.preview.canvas).toMatchObject({ unavailable: 3, count: 0 })
  await expect(saveProjectPackage(plan, { mode: 'media', scope: 'canvas', stamp: plan.preview.canvas.stamp }, zip)).rejects.toThrow()
  await saveProjectPackage(plan, { mode: 'edit', scope: 'canvas', stamp: plan.preview.canvas.stamp }, zip)
  const json = strFromU8(unzipSync(await fs.readFile(zip))['.oxlyc/project.json'])
  expect(json).not.toContain('hermes-bots-native')
  expect(json).not.toContain('oxlyc-local:')
})

it('keeps embedded images available without migrating or updating the original', async () => {
  const data = 'data:image/png;base64,YWJj'
  const old = { ...record, payload: { generationCanvas: { nodes: [{ result: { url: data }, references: [data] }] } } }
  await write('.oxlyc/project.json', old)
  const plan = await planProjectPackage(root, id)
  expect(plan.preview.canvas).toMatchObject({ count: 1, bytes: 3, unavailable: 0 })
  await saveProjectPackage(plan, { mode: 'media', scope: 'canvas', stamp: plan.preview.canvas.stamp }, zip)
  expect(strFromU8(Object.values(unzipSync(await fs.readFile(zip)))[0])).toBe('abc')
  expect(await fs.readFile(path.join(root, '.oxlyc/project.json'), 'utf8')).toBe(JSON.stringify(old))
})

it('skips nested projects and linked folders, including a desktop-like sibling named after a canvas', async () => {
  await write('场次/私人.jpg', 'PRIVATE')
  await write('素材/嵌套/.oxlyc/project.json', {})
  await write('素材/嵌套/other.jpg', 'PRIVATE')
  await fs.symlink(path.join(root, '场次'), path.join(root, '素材/link'), 'junction')
  const plan = await planProjectPackage(root, id)
  expect(plan.preview.project.count).toBe(6)
  expect(plan.preview.project.files.some(file => file.includes('私人') || file.includes('嵌套'))).toBe(false)
})

it('includes media referenced only by a stable library asset ID and preserves reimportable aliases', async () => {
  const old = 'assets/imported/ref.bin'
  await write('.oxlyc/asset-path-aliases.json', { version: 1, projectId: id, paths: { [old]: ref } })
  await write('.oxlyc/project.json', { ...record, payload: { generationCanvas: {
    nodes: [{ result: { assetId: stableAssetId(id, old) } }, { references: [url(clip) + '?v=5'] }],
  } } })
  const plan = await planProjectPackage(root, id)
  expect(plan.preview.canvas.files).toEqual([ref, clip].sort())
  await saveProjectPackage(plan, { mode: 'edit', scope: 'canvas', stamp: plan.preview.canvas.stamp }, zip)
  const copy = JSON.parse(strFromU8(unzipSync(await fs.readFile(zip))['.oxlyc/project.json']))
  expect(copy.payload.generationCanvas.nodes[0].result.assetId).toBe(stableAssetId(copy.id, ref))
  expect(copy.payload.generationCanvas.nodes[1].references).toEqual([localAssetUrl(copy.id, clip)])
})
