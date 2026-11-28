import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { createMusicStorage } = require('../resources/music-workbench/music-storage')
const { createMusicFavorites } = require('../resources/music-workbench/music-favorites')
const { migrateMusicStorage } = require('../resources/music-workbench/music-storage-migration')

describe('non-destructive migration into system Music', () => {
  let root, dataRoot, musicRoot, storage, store
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'music-migration-'))
    dataRoot = path.join(root, 'profile'); musicRoot = path.join(root, '系统音乐')
    storage = createMusicStorage(dataRoot, { musicRoot }); store = createMusicFavorites(dataRoot)
  })
  afterEach(() => {
    expect(path.dirname(root)).toBe(path.resolve(os.tmpdir()))
    expect(path.basename(root)).toMatch(/^music-migration-/)
    fs.rmSync(root, { recursive: true, force: true })
  })
  function add(filePath, { provider = 'pixabay', collectionId = 'default', downloadRoot } = {}) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true }); fs.writeFileSync(filePath, `audio:${filePath}`)
    const track = { provider, id: filePath, title: '曲目', filePath }
    const item = store.add(track, collectionId); store.complete(item.id, track, downloadRoot)
    return store.get(item.id)
  }
  const run = () => migrateMusicStorage({ dataRoot, storage, store })
  it('copies project favorites, legacy favorites and generated audio, keeps originals and is idempotent', async () => {
    const category = store.createCollection('悬疑'), downloadRoot = path.join(root, 'project', '音乐')
    const project = add(path.join(downloadRoot, '收藏音乐', category.name, 'project.mp3'), { collectionId: category.id, downloadRoot })
    const legacy = add(path.join(dataRoot, 'favorites', 'legacy.mp3'))
    const generated = add(path.join(dataRoot, 'generated-music', 'generated.mp3'), { provider: 'generated', collectionId: 'generated' })
    expect(await run()).toMatchObject({ copied: 3, updated: 3, failed: 0 })
    for (const [item, folder] of [[project, path.join('收藏音乐', category.name)], [legacy, '收藏音乐'], [generated, 'AI生成']]) {
      const migrated = store.get(item.id)
      expect(migrated).toMatchObject({ id: item.id, createdAt: item.createdAt, collectionId: item.collectionId, status: 'ready' })
      expect(path.dirname(migrated.track.filePath)).toBe(path.join(musicRoot, folder))
      expect(fs.readFileSync(migrated.track.filePath)).toEqual(fs.readFileSync(item.track.filePath))
    }
    expect(store.get(project.id).downloadRoot).toBe(musicRoot)
    expect(store.get(generated.id).downloadRoot).toBeUndefined()
    expect(await run()).toMatchObject({ copied: 0, updated: 0, failed: 0 })
  })
  it('reuses a verified pre-copy but never overwrites same-named different audio', async () => {
    const item = add(path.join(dataRoot, 'favorites', 'song.mp3'))
    const directory = path.join(musicRoot, '收藏音乐'); fs.mkdirSync(directory, { recursive: true })
    fs.writeFileSync(path.join(directory, 'song.mp3'), 'unrelated personal music')
    // Simulate copying while the running workbench still owns its live JSON file.
    const copyOnly = { ...store, relocate: () => null }
    expect(await migrateMusicStorage({ dataRoot, storage, store: copyOnly })).toMatchObject({ copied: 1, skipped: 1 })
    const filesBefore = fs.readdirSync(directory)
    expect(await run()).toMatchObject({ updated: 1, failed: 0 })
    expect(fs.readdirSync(directory)).toEqual(filesBefore)
    expect(fs.readFileSync(path.join(directory, 'song.mp3'), 'utf8')).toBe('unrelated personal music')
    expect(fs.readFileSync(store.get(item.id).track.filePath)).toEqual(fs.readFileSync(item.track.filePath))
  })
  it('keeps paths when audio is missing or the destination cannot be written, then retries', async () => {
    const item = add(path.join(dataRoot, 'favorites', 'song.mp3'))
    fs.writeFileSync(musicRoot, 'not a directory')
    expect(await run()).toMatchObject({ failed: 1, updated: 0 })
    expect(store.get(item.id).track.filePath).toBe(item.track.filePath)
    fs.unlinkSync(musicRoot); fs.unlinkSync(item.track.filePath)
    expect(await run()).toMatchObject({ failed: 1, updated: 0 })
    fs.writeFileSync(item.track.filePath, 'restored audio')
    expect(await run()).toMatchObject({ failed: 0, updated: 1 })
  })
  it('preserves an explicit custom location and ignores arbitrary imported local files', async () => {
    const item = add(path.join(dataRoot, 'favorites', 'song.mp3'))
    storage.save(path.join(root, 'chosen'))
    expect(await run()).toMatchObject({ skippedCustom: true, updated: 0 })
    expect(store.get(item.id).track.filePath).toBe(item.track.filePath)
    await storage.reset()
    const imported = add(path.join(root, 'external', 'song.mp3'))
    await run()
    expect(store.get(imported.id).track.filePath).toBe(imported.track.filePath)
  })
  it('does not resurrect a removed favorite or overwrite a category change during a copy', async () => {
    const removed = add(path.join(dataRoot, 'favorites', 'removed.mp3'))
    const moved = add(path.join(dataRoot, 'favorites', 'moved.mp3'))
    const category = store.createCollection('新分类'), relocate = store.relocate
    store.relocate = (id, ...args) => {
      if (id === removed.id) store.remove(id)
      else store.move(id, category.id)
      return relocate(id, ...args)
    }
    expect(await run()).toMatchObject({ updated: 0, skipped: 2, failed: 0 })
    expect(store.get(removed.id)).toBeUndefined()
    expect(store.get(moved.id)).toMatchObject({ collectionId: category.id, track: { filePath: moved.track.filePath } })
    store.relocate = relocate
    expect(await run()).toMatchObject({ updated: 1, failed: 0 })
    expect(path.dirname(store.get(moved.id).track.filePath)).toBe(path.join(musicRoot, '收藏音乐', category.name))
  })
})
