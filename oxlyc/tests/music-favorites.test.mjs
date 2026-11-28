/* global Response, Buffer */
import { describe, it, expect, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { createMusicFavorites } = require('../resources/music-workbench/music-favorites')
const { createMusicStorage } = require('../resources/music-workbench/music-storage')
const { registerFavoriteActions } = require('../resources/music-workbench/favorite-actions')

async function withLibrary(run) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'music-favorites-'))
  try {
    const store = createMusicFavorites(root), storage = createMusicStorage(root, { musicRoot: path.join(root, '音乐') })
    storage.save(path.join(root, 'chosen music folder'))
    const handlers = new Map(), dialog = { showSaveDialog: vi.fn() }, shell = { showItemInFolder: vi.fn() }
    const track = { id: '1', title: 'Piano', provider: 'chosic', duration: 30, audioUrl: 'https://www.chosic.com/wp-content/uploads/1.mp3', license: 'Credit the artist' }
    const sessions = new Map([['search', { tracks: [track], downloads: new Map() }]])
    const fetchAudio = vi.fn(async () => new Response(Buffer.alloc(2048, 3)))
    const emit = vi.fn()
    registerFavoriteActions({ ipcMain: { handle: (name, action) => handlers.set(name, action) }, dialog, shell, store, storage, sessions, fetchAudio, safeName: title => title, emit })
    await run({ root, store, storage, dialog, shell, fetchAudio, sessions, emit, invoke: (action, input) => handlers.get(`music:${action}`)({}, input) })
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
}
describe('favorites and independent save-as copies', () => {
  it('deletes a custom category atomically while preserving favorites, files and system categories', () => withLibrary(async h => {
    const category = h.store.createCollection('战斗类')
    const other = h.store.createCollection('其他配乐')
    const { item } = await h.invoke('favorites-add', { sessionId: 'search', index: 0, collectionId: category.id })
    const bytes = fs.readFileSync(item.track.filePath)
    const unrelated = h.store.add({ ...item.track, id: 'other-track' }, other.id)
    expect(await h.invoke('favorites-delete-collection', { id: category.id })).toMatchObject({ ok: true, moved: 1 })
    const reopened = createMusicFavorites(h.root).list()
    expect(reopened.collections.some(group => group.id === category.id)).toBe(false)
    const moved = reopened.items.find(track => track.id === item.id)
    expect(moved).toEqual({ ...item, collectionId: 'default', track: { ...item.track, filePath: path.join(h.storage.directory('favorites'), path.basename(item.track.filePath)) } })
    expect(fs.readFileSync(moved.track.filePath)).toEqual(bytes)
    expect(reopened.items.find(track => track.id === unrelated.id).collectionId).toBe(other.id)
    expect(fs.readFileSync(item.track.filePath)).toEqual(bytes)
    const snapshot = fs.readFileSync(path.join(h.root, 'music-favorites.json'), 'utf8')
    for (const id of ['all', 'default', 'generated', 'missing-category']) expect(await h.invoke('favorites-delete-collection', { id })).toMatchObject({ ok: false })
    expect(fs.readFileSync(path.join(h.root, 'music-favorites.json'), 'utf8')).toBe(snapshot)
    const empty = h.store.createCollection('空分类')
    expect(await h.invoke('favorites-delete-collection', { id: empty.id })).toMatchObject({ ok: true, moved: 0 })
  }))
  it('keeps late download completion in default favorites after its category is removed', () => withLibrary(async h => {
    const category = h.store.createCollection('下载中')
    let release
    h.fetchAudio.mockImplementationOnce(() => new Promise(resolve => { release = () => resolve(new Response(Buffer.alloc(2048, 7))) }))
    const downloading = h.invoke('favorites-add', { sessionId: 'search', index: 0, collectionId: category.id })
    await vi.waitFor(() => expect(release).toBeTypeOf('function'))
    expect(await h.invoke('favorites-delete-collection', { id: category.id })).toMatchObject({ ok: true, moved: 1 })
    release()
    const result = await downloading
    expect(result).toMatchObject({ ok: true, item: { collectionId: 'default', status: 'ready' } })
    expect(fs.existsSync(result.item.track.filePath)).toBe(true)
    expect(createMusicFavorites(h.root).list().collections.some(group => group.id === category.id)).toBe(false)
  }))
  it('preserves the category and membership if the atomic metadata replacement fails', () => withLibrary(async h => {
    const category = h.store.createCollection('保留分类')
    h.store.add(h.sessions.get('search').tracks[0], category.id)
    const filename = path.join(h.root, 'music-favorites.json'), original = fs.readFileSync(filename, 'utf8')
    const rename = vi.spyOn(fs, 'renameSync').mockImplementationOnce(() => { throw new Error('模拟写入失败') })
    try { expect(await h.invoke('favorites-delete-collection', { id: category.id })).toMatchObject({ ok: false }) }
    finally { rename.mockRestore() }
    expect(fs.readFileSync(filename, 'utf8')).toBe(original)
    expect(createMusicFavorites(h.root).list().items[0].collectionId).toBe(category.id)
  }))
  it('reveals the downloaded favorite and rechecks existence when the menu action is clicked', () => withLibrary(async h => {
    expect(await h.invoke('track-local-file', { sessionId: 'search', index: 0 })).toMatchObject({ ok: true, available: false })
    expect(await h.invoke('track-reveal', { sessionId: 'search', index: 0 })).toMatchObject({ ok: false })
    expect(h.fetchAudio).not.toHaveBeenCalled()
    const { item } = await h.invoke('favorites-add', { sessionId: 'search', index: 0 })
    expect(await h.invoke('track-local-file', { favoriteId: item.id })).toMatchObject({ available: true })
    expect(await h.invoke('track-reveal', { favoriteId: item.id })).toMatchObject({ ok: true })
    expect(h.shell.showItemInFolder).toHaveBeenCalledExactlyOnceWith(item.track.filePath)
    fs.unlinkSync(item.track.filePath)
    expect(await h.invoke('track-local-file', { favoriteId: item.id })).toMatchObject({ available: false })
    expect(await h.invoke('track-reveal', { favoriteId: item.id })).toMatchObject({ ok: false, error: expect.stringContaining('不在原位置') })
    expect(h.shell.showItemInFolder).toHaveBeenCalledTimes(1)
    expect(h.fetchAudio).toHaveBeenCalledTimes(1)
  }))
  it('reveals cached search and generated files by their stored references, preserving spaces and Unicode paths', () => withLibrary(async h => {
    const cachedPath = path.join(h.root, '已下载 音乐.wav')
    const generatedPath = path.join(h.root, 'AI 战斗配乐.mp3')
    fs.writeFileSync(cachedPath, Buffer.alloc(2048)); fs.writeFileSync(generatedPath, Buffer.alloc(2048))
    h.sessions.get('search').downloads.set(0, { ...h.sessions.get('search').tracks[0], filePath: cachedPath })
    expect(await h.invoke('track-local-file', { sessionId: 'search', index: 0 })).toMatchObject({ available: true })
    expect(await h.invoke('track-reveal', { sessionId: 'search', index: 0, filePath: '/untrusted-path' })).toMatchObject({ ok: true })
    expect(h.shell.showItemInFolder).toHaveBeenLastCalledWith(cachedPath)
    const generated = h.store.add({ id: 'generated-1', provider: 'generated', title: '战斗配乐', filePath: generatedPath }, 'generated')
    expect(await h.invoke('track-reveal', { favoriteId: generated.id })).toMatchObject({ ok: true })
    expect(h.shell.showItemInFolder).toHaveBeenLastCalledWith(generatedPath)
    expect(await h.invoke('track-reveal', { sessionId: 'missing', index: 0 })).toMatchObject({ ok: false })
    expect(h.fetchAudio).not.toHaveBeenCalled()
  }))
  it('records before downloading, deduplicates concurrent saves, persists categories, and preserves the original on save-as/cancel', () => withLibrary(async h => {
    let release
    h.fetchAudio.mockImplementationOnce(() => new Promise(resolve => { release = () => resolve(new Response(Buffer.alloc(2048, 9))) }))
    const first = h.invoke('favorites-add', { sessionId: 'search', index: 0 })
    await vi.waitFor(() => expect(release).toBeTypeOf('function'))
    expect(h.store.list().items).toMatchObject([{ status: 'pending', collectionId: 'default' }])
    const battle = h.store.createCollection('战斗类')
    const duplicate = h.invoke('favorites-add', { sessionId: 'search', index: 0, collectionId: battle.id })
    release()
    const result = await first; await duplicate
    expect(result.ok).toBe(true)
    expect(h.fetchAudio).toHaveBeenCalledOnce()
    const reopened = createMusicFavorites(h.root)
    expect(reopened.list().items).toHaveLength(1)
    const item = reopened.get(result.item.id)
    expect(item.collectionId).toBe(battle.id)
    expect(path.dirname(item.track.filePath)).toBe(path.join(h.storage.directory('favorites'), '战斗类'))
    const original = fs.readFileSync(item.track.filePath)
    const destination = path.join(h.root, 'second copy.mp3')
    h.dialog.showSaveDialog.mockResolvedValue({ canceled: false, filePath: destination })
    expect(await h.invoke('track-save-as', { favoriteId: item.id })).toMatchObject({ ok: true, filePath: destination })
    expect(fs.readFileSync(destination)).toEqual(original)
    expect(fs.readFileSync(item.track.filePath)).toEqual(original)
    h.dialog.showSaveDialog.mockResolvedValue({ canceled: true })
    expect(await h.invoke('track-save-as', { favoriteId: item.id })).toMatchObject({ canceled: true })
    expect(h.fetchAudio).toHaveBeenCalledOnce()
    h.dialog.showSaveDialog.mockResolvedValue({ canceled: false, filePath: item.track.filePath })
    expect(await h.invoke('track-save-as', { favoriteId: item.id })).toMatchObject({ ok: false, error: expect.stringContaining('原音乐文件会保留') })
  }))
  it('retains failed downloads for retry, and a late completion cannot resurrect a removed favorite', () => withLibrary(async h => {
    h.fetchAudio.mockResolvedValueOnce(new Response('unavailable', { status: 503 }))
    expect(await h.invoke('favorites-add', { sessionId: 'search', index: 0 })).toMatchObject({ ok: false, recorded: true })
    const item = h.store.list().items[0]
    expect(item.status).toBe('failed')
    expect(fs.readdirSync(h.storage.directory('favorites'))).toEqual([])
    let release
    h.fetchAudio.mockImplementationOnce(() => new Promise(resolve => { release = () => resolve(new Response(Buffer.alloc(2048))) }))
    const retry = h.invoke('favorites-add', { favoriteId: item.id })
    await vi.waitFor(() => expect(release).toBeTypeOf('function'))
    await h.invoke('favorites-remove', { id: item.id })
    release(); expect(await retry).toMatchObject({ removed: true })
    expect(createMusicFavorites(h.root).list().items).toEqual([])
  }))
  it('keeps generated audio in its original folder and plays it without a network request', () => withLibrary(async h => {
    const filePath = path.join(h.root, 'generated-original.mp3')
    fs.writeFileSync(filePath, Buffer.alloc(2048))
    const track = { id: 'generation-1', provider: 'generated', title: '战斗配乐', filePath, duration: 10 }
    const item = h.store.add(track, 'generated'); h.store.complete(item.id, track)
    const result = await h.invoke('favorites-play', { id: item.id, collectionId: 'generated' })
    expect(result).toMatchObject({ ok: true, track: { favoriteId: item.id, filePath, provider: 'generated' } })
    expect(h.fetchAudio).not.toHaveBeenCalled()
    await h.invoke('favorites-move', { id: item.id, collectionId: 'default' })
    expect(createMusicFavorites(h.root).get(item.id).track.filePath).toBe(filePath)
    await h.invoke('favorites-remove', { id: item.id })
    expect(fs.existsSync(filePath)).toBe(true)
  }))
  it('preserves an unreadable library instead of silently overwriting it', () => withLibrary(async h => {
    const file = path.join(h.root, 'music-favorites.json'); fs.writeFileSync(file, '{broken')
    expect(await h.invoke('favorites-add', { sessionId: 'search', index: 0 })).toMatchObject({ ok: false })
    expect(fs.readFileSync(file, 'utf8')).toBe('{broken')
    expect(h.fetchAudio).not.toHaveBeenCalled()
  }))
})
