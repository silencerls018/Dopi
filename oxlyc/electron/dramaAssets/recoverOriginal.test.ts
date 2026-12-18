import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { dramaImageKey, maxDramaImageBytes, writeDramaDocument } from './libraryStore'
import { recoverDramaOriginal } from './recoverOriginal'
import { localAssetUrl } from '../assets/assetPaths'

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j8l8AAAAASUVORK5CYII=', 'base64')
const bytes = Buffer.concat([png, Buffer.alloc(300_000, 21)])
const key = dramaImageKey(bytes)
const image = { projectId: 'A', mediaKey: key, url: localAssetUrl('A', key), name: '角色' }
const doc = { generation: { role: { selected: image, history: [image] } } }
let sandbox: string, root: string, target: string
const recover = () => recoverDramaOriginal('A', key, () => root)

function put(relative: string, data = bytes) {
  const file = path.join(root, relative)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, data)
  return file
}

beforeEach(() => {
  sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi-recover-image-'))
  root = path.join(sandbox, 'project')
  target = path.join(root, key)
  fs.mkdirSync(root)
  writeDramaDocument(root, 'A', 0, doc)
})
afterEach(() => fs.rmSync(sandbox, { recursive: true, force: true }))

it.each(['成果/1-1/图片/图片(7).png', '素材/角色/角色 A.jpg', 'assets/generated/date/img.bin', '全剧资产原图/角色.png'])(
  'restores only the missing original by content from %s, independently of future edits', async relative => {
    const library = path.join(root, '.oxlyc/drama-assets.json')
    const before = fs.readFileSync(library)
    const copy = put(relative)
    const other = put('素材/单独/角色.png', png)
    expect(await Promise.all([recover(), recover()])).toEqual(['restored', 'restored'])
    expect(fs.readFileSync(target).equals(bytes)).toBe(true)
    expect(fs.readFileSync(other).equals(png)).toBe(true)
    expect(fs.readFileSync(copy).equals(bytes)).toBe(true)
    fs.writeFileSync(copy, png)
    expect(await recover()).toBe('available')
    expect(fs.readFileSync(target).equals(bytes)).toBe(true)
    expect(fs.readFileSync(library).equals(before)).toBe(true)
    expect(fs.readdirSync(path.dirname(target))).toEqual([path.basename(target)])
  })

it('skips matching previews, other projects, oversized files and same-name lookalikes', async () => {
  put('素材/角色/角色.png', png)
  put('成果/旧工程/.oxlyc/project.json', Buffer.from('{}'))
  put('成果/旧工程/成果/角色.png')
  put('assets/legacy/project.json', Buffer.from('{}'))
  put('assets/legacy/角色.png')
  put('assets/oxlyc-preview-cache/角色.png')
  put('.oxlyc/cache/previews/角色.png')
  put('outside/角色.png')
  fs.truncateSync(put('素材/巨大图片.png'), maxDramaImageBytes + 1)
  expect(await recover()).toBe('not-found')
  expect(fs.existsSync(target)).toBe(false)
})

it('does not follow links into a candidate directory, nor publish through a linked media directory', async () => {
  const other = path.join(sandbox, 'elsewhere')
  fs.mkdirSync(other)
  fs.writeFileSync(path.join(other, 'same.png'), bytes)
  fs.symlinkSync(other, path.join(root, '素材'), 'junction')
  const hidden = path.dirname(put('unmanaged/copy.png'))
  fs.symlinkSync(hidden, path.join(root, '成果'), 'junction')
  expect(await recover()).toBe('not-found')
  put('assets/img.png')
  fs.symlinkSync(other, path.dirname(target), 'junction')
  await expect(recover()).rejects.toThrow()
  expect(fs.readdirSync(other)).toEqual(['same.png'])
})

it('refuses invalid keys, unreferenced content and a foreign owner even when the matching bytes exist', async () => {
  put('素材/candidate.png')
  await expect(recoverDramaOriginal('A', key + '/../escape', () => root)).rejects.toThrow()
  await expect(recoverDramaOriginal('A', dramaImageKey(png), () => root)).rejects.toThrow('不在')
  await expect(recoverDramaOriginal('B', key, () => root)).rejects.toThrow()
  const foreign = { ...image, projectId: 'B', url: localAssetUrl('B', key) }
  writeDramaDocument(root, 'A', 1, { generation: { role: { selected: foreign } } })
  await expect(recover()).rejects.toThrow('不在')
  expect(fs.existsSync(target)).toBe(false)
})

it('guards against an image removed while scanning and a changed project before publishing', async () => {
  put('成果/1-1/图片/图片.png')
  const searching = recover()
  writeDramaDocument(root, 'A', 1, { generation: {} })
  await expect(searching).rejects.toThrow('不在')
  writeDramaDocument(root, 'A', 2, doc)
  let active = root
  const switched = recoverDramaOriginal('A', key, () => active)
  active = sandbox
  await expect(switched).rejects.toThrow('已变更')
  expect(fs.existsSync(target)).toBe(false)
})

it('never replaces a user file that arrived during a lookup, including one with mismatched content', async () => {
  put('成果/1-1/图片/图片.png')
  const searching = recover()
  put(key, png)
  await expect(searching).rejects.toThrow('已变更')
  await expect(recover()).rejects.toThrow('已变更')
  expect(fs.readFileSync(target).equals(png)).toBe(true)
})

it('protects an original that appears at publication and cleans only the recovery temporary file', async () => {
  put('素材/候选.png')
  await expect(recoverDramaOriginal('A', key, () => {
    const folder = path.dirname(target)
    if (fs.existsSync(folder) && fs.readdirSync(folder).some(name => name.endsWith('.tmp'))) put(key, png)
    return root
  })).rejects.toThrow('已变更')
  expect(fs.readdirSync(path.dirname(target))).toEqual([path.basename(target)])
  expect(fs.readFileSync(target).equals(png)).toBe(true)
})

it('never substitutes a matching digest with a mismatched image format', async () => {
  const mediaKey = key.replace('.png', '.jpg')
  const bad = { ...image, mediaKey, url: localAssetUrl('A', mediaKey) }
  writeDramaDocument(root, 'A', 1, { generation: { role: { selected: bad } } })
  put('成果/图片.jpg')
  expect(await recoverDramaOriginal('A', mediaKey, () => root)).toBe('not-found')
  expect(fs.existsSync(path.join(root, mediaKey))).toBe(false)
})

it('recovers a prior version without changing which image is selected', async () => {
  const newest = { ...image, mediaKey: dramaImageKey(png), url: localAssetUrl('A', dramaImageKey(png)) }
  put(newest.mediaKey, png)
  put('成果/原图.png')
  writeDramaDocument(root, 'A', 1, { generation: { role: { selected: newest, history: [newest, image] } } })
  expect(await recover()).toBe('restored')
  expect(fs.readFileSync(target).equals(bytes)).toBe(true)
  expect(fs.readFileSync(path.join(root, newest.mediaKey)).equals(png)).toBe(true)
  expect(JSON.parse(fs.readFileSync(path.join(root, '.oxlyc/drama-assets.json'), 'utf8')).document.generation.role.selected).toEqual(newest)
})

it('accepts only the current project main frame and invalidates previews after restoring its file', async () => {
  type Handler = (event: unknown, projectId: string, mediaKey: string) => Promise<string>
  const handlers = new Map<string, Handler>()
  const notify = vi.fn()
  vi.stubEnv('OXLYC_SETTINGS_DIR', path.join(sandbox, 'settings'))
  vi.doMock('electron', () => ({
    ipcMain: { handle: (name: string, fn: Handler) => handlers.set(name, fn) },
    app: { getAppPath: () => process.cwd() },
  }))
  vi.doMock('../projects/repository', () => ({ projectDirById: () => root }))
  vi.doMock('../assets/assetEvents', () => ({ broadcastAssetsUpdated: notify }))
  try {
    const { registerDramaLibraryIpc } = await import('./libraryIpc')
    registerDramaLibraryIpc()
    const invoke = handlers.get('oxlyc:drama-assets:recover-original')!
    const frame = {}
    let active = 'B'
    const sender = { mainFrame: frame, getURL: () => 'file:///app#studio?projectId=' + active, isDestroyed: () => false }
    const run = (senderFrame: object) => invoke({ senderFrame, sender }, 'A', key)
    put('成果/1-1/图片/图片(7).png')
    await expect(run(frame)).rejects.toThrow('原项目')
    active = 'A'
    await expect(run({})).rejects.toThrow('原项目')
    expect(fs.existsSync(target)).toBe(false)
    expect(await run(frame)).toBe('restored')
    expect(await run(frame)).toBe('available')
    expect(notify).toHaveBeenCalledExactlyOnceWith('A')
  } finally {
    vi.doUnmock('electron')
    vi.doUnmock('../projects/repository')
    vi.doUnmock('../assets/assetEvents')
    vi.unstubAllEnvs()
  }
}, 30_000)
