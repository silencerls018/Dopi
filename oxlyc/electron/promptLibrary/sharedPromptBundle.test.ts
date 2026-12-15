import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

let root = ''
const appState = vi.hoisted(() => ({ isPackaged: false }))
vi.mock('electron', () => ({ app: { getPath: () => root, getAppPath: () => root, get isPackaged() { return appState.isPackaged } } }))
import { promptFingerprint, readSharedPromptBundle, type SharedPrompt, type SharedPromptMedia } from './sharedPromptBundle'
import { promptCoverPath, promptCoverRoot } from './promptCoverStorage'
import { addUserPrompt, listUserPrompts, resetUserPromptCache, syncSharedPrompts, updateUserPrompt } from './userPromptStore'

let bundleFile = ''
const first: SharedPrompt = { id: `shared-${'a'.repeat(24)}`, title: '镜头提示', prompt: '缓慢推进', promptType: 'video', tags: ['镜头'] }
const second: SharedPrompt = { id: `shared-${'b'.repeat(24)}`, title: '肖像', prompt: '逆光肖像', promptType: 'image', tags: [] }
const writeBundle = (prompts: unknown[] = [first, second]) => fs.writeFileSync(bundleFile, JSON.stringify({ schema: 'oxlyc-prompt-bundle/v1', prompts }))
const libraryFile = () => path.join(root, 'prompt-library-user.json')
const writeMediaBundle = (prompts: SharedPrompt[]) => fs.writeFileSync(bundleFile, JSON.stringify({
  schema: 'oxlyc-prompt-bundle/v2', prompts: prompts.map(item => ({ cover: null, referenceImages: [], ...item })),
}))
function media(content: string, extension = 'mp4'): SharedPromptMedia {
  const bytes = Buffer.from(content)
  const sha256 = crypto.createHash('sha256').update(bytes).digest('hex')
  const file = `media/${sha256}.${extension}`
  fs.mkdirSync(path.join(root, 'media'), { recursive: true })
  fs.writeFileSync(path.join(root, file), bytes)
  return { file, sha256, bytes: bytes.length, type: extension === 'mp4' ? 'video' : 'image' }
}

beforeEach(() => {
  appState.isPackaged = false
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-prompt-sync-'))
  vi.stubEnv('OXLYC_SETTINGS_DIR', root)
  bundleFile = path.join(root, 'bundle.json')
  writeBundle()
  resetUserPromptCache()
})
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); resetUserPromptCache(); fs.rmSync(root, { recursive: true, force: true }) })

describe('explicit shared prompt sync', () => {
  it('preserves an edit made while asynchronous media verification is running', async () => {
    const local = addUserPrompt({ title: 'Private', prompt: 'before', promptType: 'image' })
    writeMediaBundle([{ ...first, cover: media('video') }])
    let edited = false
    await expect(syncSharedPrompts(bundleFile, new Map(), completed => {
      if (completed > 0 && !edited) { edited = true; updateUserPrompt(local.id, { prompt: 'edited while syncing' }) }
    })).rejects.toThrow('已保留你的修改')
    expect(edited).toBe(true)
    expect(listUserPrompts()).toHaveLength(1)
    expect(listUserPrompts()[0].prompt).toBe('edited while syncing')
    expect(JSON.parse(fs.readFileSync(libraryFile(), 'utf8'))[0].prompt).toBe('edited while syncing')
    expect(fs.existsSync(path.join(root, 'prompt-library-backups'))).toBe(false)
  })
  it('an empty release seed preserves user prompts and previously imported media', async () => {
    addUserPrompt({ title: 'Private', prompt: 'Keep my text', promptType: 'image' })
    writeMediaBundle([{ ...first, cover: media('previously imported video') }])
    await syncSharedPrompts(bundleFile)
    const original = fs.readFileSync(libraryFile(), 'utf8')
    const files = fs.readdirSync(promptCoverRoot()).map(name => ({ name, bytes: fs.readFileSync(path.join(promptCoverRoot(), name)) }))
    writeMediaBundle([])
    resetUserPromptCache()
    await syncSharedPrompts(bundleFile)
    expect(fs.readFileSync(libraryFile(), 'utf8')).toBe(original)
    for (const file of files) expect(fs.readFileSync(path.join(promptCoverRoot(), file.name))).toEqual(file.bytes)
    expect(listUserPrompts()).toHaveLength(2)
  })

  it('does not import on list or restart, then imports once only when requested', async () => {
    expect(listUserPrompts()).toEqual([])
    resetUserPromptCache()
    expect(listUserPrompts()).toEqual([])
    expect(fs.existsSync(libraryFile())).toBe(false)
    const result = await syncSharedPrompts(bundleFile)
    expect(result).toMatchObject({ added: 2, updated: 0, preserved: 0 })
    const saved = fs.readFileSync(libraryFile(), 'utf8')
    expect(await syncSharedPrompts(bundleFile)).toMatchObject({ added: 0, updated: 0, unchanged: 2 })
    expect(fs.readFileSync(libraryFile(), 'utf8')).toBe(saved)
    resetUserPromptCache()
    expect(listUserPrompts()).toEqual(result.prompts)
  })

  it('skips identical private text without adopting it and backs up before adding other rows', async () => {
    const existing = addUserPrompt({ ...first, cover: { url: 'local://private.mp4', type: 'video' } })
    const privatePrompt = addUserPrompt({ title: '私有', prompt: '本机内容', promptType: 'image' })
    const original = fs.readFileSync(libraryFile(), 'utf8')
    const result = await syncSharedPrompts(bundleFile)
    expect(result).toMatchObject({ added: 1, unchanged: 1 })
    expect(result.prompts).toHaveLength(3)
    expect(result.prompts.find(p => p.id === existing.id)).toEqual(existing)
    expect(result.prompts.find(p => p.id === privatePrompt.id)).toEqual(privatePrompt)
    const backups = path.join(root, 'prompt-library-backups')
    expect(fs.readFileSync(path.join(backups, fs.readdirSync(backups)[0]), 'utf8')).toBe(original)
  })

  it('updates unedited imported text, while keeping local edits, covers and user additions', async () => {
    const initial = await syncSharedPrompts(bundleFile)
    const local = initial.prompts.find(p => p.title === second.title)!
    updateUserPrompt(local.id, { prompt: '我改过的正文' })
    const video = initial.prompts.find(p => p.title === first.title)!
    updateUserPrompt(video.id, { cover: { url: 'local://cover.mp4', type: 'video' } })
    writeBundle([{ ...first, prompt: '新版推进' }, { ...second, prompt: '新版肖像' }])
    const result = await syncSharedPrompts(bundleFile)
    expect(result).toMatchObject({ added: 0, updated: 1, preserved: 1 })
    expect(result.prompts.find(p => p.id === local.id)?.prompt).toBe('我改过的正文')
    expect(result.prompts.find(p => p.id === video.id)).toMatchObject({ prompt: '新版推进', mediaUrl: 'local://cover.mp4' })
    expect(await syncSharedPrompts(bundleFile)).toMatchObject({ added: 0, updated: 0, preserved: 1 })
  })

  it('rejects duplicate or malformed bundles before changing the library', async () => {
    addUserPrompt({ prompt: 'keep', promptType: 'image' })
    const original = fs.readFileSync(libraryFile(), 'utf8')
    for (const prompts of [[first, first], [first, { ...second, promptType: 'audio' }]]) {
      writeBundle(prompts)
      await expect(syncSharedPrompts(bundleFile)).rejects.toThrow('无效或重复')
      expect(fs.readFileSync(libraryFile(), 'utf8')).toBe(original)
    }
  })

  it('does not overwrite an unreadable local library', async () => {
    fs.writeFileSync(libraryFile(), 'broken local data')
    await expect(syncSharedPrompts(bundleFile)).rejects.toThrow()
    expect(fs.readFileSync(libraryFile(), 'utf8')).toBe('broken local data')
  })

  it('keeps disk and cache unchanged if the atomic commit fails', async () => {
    const local = addUserPrompt({ prompt: 'keep', promptType: 'image' })
    const original = fs.readFileSync(libraryFile(), 'utf8')
    vi.spyOn(fs, 'renameSync').mockImplementation(() => { throw new Error('disk unavailable') })
    await expect(syncSharedPrompts(bundleFile)).rejects.toThrow('disk unavailable')
    expect(fs.readFileSync(libraryFile(), 'utf8')).toBe(original)
    expect(listUserPrompts()).toEqual([local])
  })

  it('uses the empty source seed on a fresh checkout and the private bundle only in development', () => {
    const publicDir = path.join(root, 'resources', 'prompt-library')
    fs.mkdirSync(publicDir, { recursive: true })
    fs.copyFileSync(path.resolve('resources/prompt-library/prompts.json'), path.join(publicDir, 'prompts.json'))
    expect(readSharedPromptBundle()).toEqual({ schema: 'oxlyc-prompt-bundle/v2', prompts: [] })

    const privateDir = path.join(root, '.runtime', 'prompt-library')
    fs.mkdirSync(privateDir, { recursive: true })
    fs.copyFileSync(bundleFile, path.join(privateDir, 'prompts.json'))
    expect(readSharedPromptBundle().prompts).toEqual([first, second])

    appState.isPackaged = true
    expect(readSharedPromptBundle().prompts).toEqual([])
  })

  it('copies image/video covers and reference images once into portable user storage', async () => {
    const video = media('video content')
    const image = media('image content', 'png')
    writeMediaBundle([{ ...first, cover: video, referenceImages: [{ media: image, title: '参考图' }] }, { ...second, cover: image }])
    const result = await syncSharedPrompts(bundleFile)
    const importedVideo = result.prompts.find(item => item.promptType === 'video')!
    const importedImage = result.prompts.find(item => item.promptType === 'image')!
    expect(fs.readFileSync(promptCoverPath(importedVideo.mediaUrl)!, 'utf8')).toBe('video content')
    expect(importedVideo.referenceImages?.[0].url).toBe(importedImage.mediaUrl)
    expect(fs.readdirSync(promptCoverRoot())).toHaveLength(2)
    const original = fs.readFileSync(libraryFile(), 'utf8')
    expect(await syncSharedPrompts(bundleFile)).toMatchObject({ added: 0, updated: 0, unchanged: 2 })
    expect(fs.readFileSync(libraryFile(), 'utf8')).toBe(original)
    // Restoring a missing copied asset does not duplicate or rewrite the text.
    fs.unlinkSync(promptCoverPath(importedVideo.mediaUrl)!)
    await syncSharedPrompts(bundleFile)
    expect(fs.readFileSync(promptCoverPath(importedVideo.mediaUrl)!, 'utf8')).toBe('video content')
  })

  it('backfills v1 imports while keeping local text edits and existing custom covers', async () => {
    const initial = await syncSharedPrompts(bundleFile)
    const video = initial.prompts.find(item => item.promptType === 'video')!
    const image = initial.prompts.find(item => item.promptType === 'image')!
    updateUserPrompt(video.id, { prompt: '用户修改的正文' })
    updateUserPrompt(image.id, { cover: { url: 'local://custom.png', type: 'image' } })
    writeMediaBundle([{ ...first, cover: media('video') }, { ...second, cover: media('image', 'png') }])
    const result = await syncSharedPrompts(bundleFile)
    expect(result).toMatchObject({ added: 0, updated: 1, preserved: 2 })
    expect(result.prompts.find(item => item.id === video.id)).toMatchObject({ prompt: '用户修改的正文', mediaType: 'video' })
    expect(promptCoverPath(result.prompts.find(item => item.id === video.id)!.mediaUrl)).toBeTruthy()
    expect(result.prompts.find(item => item.id === image.id)?.mediaUrl).toBe('local://custom.png')
  })

  it('updates unedited shared media but keeps an explicitly removed cover and edited references', async () => {
    const oldVideo = media('old video')
    const oldImage = media('old image', 'png')
    writeMediaBundle([{ ...first, cover: oldVideo }, { ...second, cover: oldImage, referenceImages: [{ media: oldImage }] }])
    const initial = await syncSharedPrompts(bundleFile)
    const video = initial.prompts.find(item => item.promptType === 'video')!
    const image = initial.prompts.find(item => item.promptType === 'image')!
    updateUserPrompt(video.id, { cover: null })
    updateUserPrompt(image.id, { referenceImages: [{ url: 'local://my-reference.png' }] })
    const newImage = media('new image', 'png')
    writeMediaBundle([{ ...first, prompt: '新版正文', cover: media('new video') }, { ...second, cover: newImage, referenceImages: [] }])
    const result = await syncSharedPrompts(bundleFile)
    expect(result.prompts.find(item => item.id === video.id)).toMatchObject({ prompt: '新版正文', mediaUrl: '' })
    expect(result.prompts.find(item => item.id === image.id)?.referenceImages).toEqual([{ url: 'local://my-reference.png' }])
    expect(await syncSharedPrompts(bundleFile)).toMatchObject({ added: 0, updated: 0, preserved: 2 })
  })

  it('replaces an untouched shared cover when the publisher changes it', async () => {
    writeMediaBundle([{ ...first, cover: media('old video') }])
    const initial = (await syncSharedPrompts(bundleFile)).prompts[0]
    writeMediaBundle([{ ...first, cover: media('new video') }])
    const result = await syncSharedPrompts(bundleFile)
    expect(result).toMatchObject({ added: 0, updated: 1, preserved: 0 })
    expect(result.prompts[0].id).toBe(initial.id)
    expect(fs.readFileSync(promptCoverPath(result.prompts[0].mediaUrl)!, 'utf8')).toBe('new video')
  })

  it('detaches private entries accidentally adopted by the old sync version', async () => {
    const privatePrompt = addUserPrompt(first)
    fs.writeFileSync(libraryFile(), JSON.stringify([{ ...privatePrompt, sharedPrompt: { id: first.id, fingerprint: promptFingerprint(first) } }]))
    writeMediaBundle([{ ...first, cover: media('video') }])
    expect((await syncSharedPrompts(bundleFile)).prompts).toEqual([privatePrompt])
    expect(fs.existsSync(promptCoverRoot())).toBe(false)
    writeMediaBundle([{ ...first, prompt: '新的共享版本', cover: media('video') }])
    expect((await syncSharedPrompts(bundleFile)).prompts.find(item => item.id === privatePrompt.id)).toEqual(privatePrompt)
  })

  it('fails before changing data or copying files when any bundled asset is corrupt or missing', async () => {
    const local = addUserPrompt({ prompt: 'keep', promptType: 'image' })
    const original = fs.readFileSync(libraryFile(), 'utf8')
    const video = media('video')
    const image = media('image', 'png')
    writeMediaBundle([{ ...first, cover: video, referenceImages: [{ media: image }] }])
    fs.writeFileSync(path.join(root, image.file), 'wrong')
    await expect(syncSharedPrompts(bundleFile)).rejects.toThrow('损坏')
    expect(fs.existsSync(promptCoverRoot())).toBe(false)
    fs.unlinkSync(path.join(root, image.file))
    await expect(syncSharedPrompts(bundleFile)).rejects.toThrow()
    expect(fs.readFileSync(libraryFile(), 'utf8')).toBe(original)
    expect(listUserPrompts()).toEqual([local])
  })

  it('rolls back copied media if JSON persistence fails and keeps pre-existing covers', async () => {
    const local = addUserPrompt({ prompt: 'keep', promptType: 'image' })
    fs.mkdirSync(promptCoverRoot(), { recursive: true })
    fs.writeFileSync(path.join(promptCoverRoot(), 'private.png'), 'private')
    writeMediaBundle([{ ...first, cover: media('video') }])
    vi.spyOn(fs, 'renameSync').mockImplementation(() => { throw new Error('disk unavailable') })
    await expect(syncSharedPrompts(bundleFile)).rejects.toThrow('disk unavailable')
    expect(fs.readdirSync(promptCoverRoot())).toEqual(['private.png'])
    expect(listUserPrompts()).toEqual([local])
  })

  it('rejects traversal and image/video mismatches before touching local data', async () => {
    const asset = media('video')
    for (const cover of [{ ...asset, file: '../secret.mp4' }, asset]) {
      writeMediaBundle([{ ...second, cover }])
      await expect(syncSharedPrompts(bundleFile)).rejects.toThrow()
      expect(fs.existsSync(libraryFile())).toBe(false)
    }
  })
})
