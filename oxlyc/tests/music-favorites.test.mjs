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
    const unrelated = h.store.add({ ...item.track, id: 'other-track' }, other.id)
    expect(await h.invoke('favorites-delete-collection', { id: category.id })).toMatchObject({ ok: true, moved: 1 })
    const reopened = createMusicFavorites(h.root).list()
    expect(reopened.collections.some(group => group.id === category.id)).toBe(false)
    const moved = reopened.items.find(track => track.id === item.id)
    expect(moved).toEqual({ ...item, collectionId: 'default' })
    expect(reopened.items.find(track => track.id === unrelated.id).collectionId).toBe(other.id)
    expect(h.fetchAudio).not.toHaveBeenCalled()
    const snapshot = fs.readFileSync(path.join(h.root, 'music-favorites.json'), 'utf8')
    for (const id of ['all', 'default', 'generated', 'missing-category']) expect(await h.invoke('favorites-delete-collection', { id })).toMatchObject({ ok: false })
    expect(fs.readFileSync(path.join(h.root, 'music-favorites.json'), 'utf8')).toBe(snapshot)
    const empty = h.store.createCollection('空分类')
    expect(await h.invoke('favorites-delete-collection', { id: empty.id })).toMatchObject({ ok: true, moved: 0 })
  }))
  it('streams a network favorite and references a local original without making copies', () => withLibrary(async h => {
    const original = path.join(h.root, 'local.wav')
    fs.writeFileSync(original, Buffer.alloc(2048))
    h.sessions.get('search').tracks.push({ provider: 'local', title: 'Local', filePath: original })
    const local = await h.invoke('favorites-add', { sessionId: 'search', index: 1 })
    expect(local.item).toMatchObject({ status: 'ready', track: { filePath: original } })
    const { item } = await h.invoke('favorites-add', { sessionId: 'search', index: 0 })
    expect(item.status).toBe('linked')
    expect((await h.invoke('favorites-play', { id: item.id })).track).toMatchObject({ preview: true, fileUrl: expect.stringMatching(/^music-preview:/) })
    expect(h.fetchAudio).not.toHaveBeenCalled()
    expect(fs.existsSync(h.storage.directory('favorites')) && fs.readdirSync(h.storage.directory('favorites')).length > 0).toBe(false)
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
    const track = { ...h.sessions.get('search').tracks[0], filePath: path.join(h.root, 'legacy.mp3') }
    fs.writeFileSync(track.filePath, Buffer.alloc(2048))
    const item = h.store.complete(h.store.add(track).id, track)
    expect(await h.invoke('track-local-file', { favoriteId: item.id })).toMatchObject({ available: true })
    expect(await h.invoke('track-reveal', { favoriteId: item.id })).toMatchObject({ ok: true })
    expect(h.shell.showItemInFolder).toHaveBeenCalledExactlyOnceWith(item.track.filePath)
    fs.unlinkSync(item.track.filePath)
    expect(await h.invoke('track-local-file', { favoriteId: item.id })).toMatchObject({ available: false })
    expect(await h.invoke('track-reveal', { favoriteId: item.id })).toMatchObject({ ok: false, error: expect.stringContaining('不在原位置') })
    expect(h.shell.showItemInFolder).toHaveBeenCalledTimes(1)
    expect(h.fetchAudio).not.toHaveBeenCalled()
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
  it('remembers only completed exports on this device, without changing playback or sync', () => withLibrary(async h => {
    const { item } = await h.invoke('favorites-add', { sessionId: 'search', index: 0 })
    const destination = path.join(h.root, '我的 音乐.mp3')
    const reference = { favoriteId: item.id, filePath: '/untrusted-path' }
    const before = h.store.exportLinks()
    expect(await h.invoke('track-local-file', reference)).toMatchObject({ available: false })
    h.dialog.showSaveDialog.mockResolvedValueOnce({ canceled: true })
    expect(await h.invoke('track-save-as', { ...reference, reveal: true })).toMatchObject({ canceled: true })
    expect(h.fetchAudio).not.toHaveBeenCalled()
    h.dialog.showSaveDialog.mockResolvedValue({ canceled: false, filePath: destination })
    h.fetchAudio.mockResolvedValueOnce(new Response(Buffer.alloc(32)))
    expect(await h.invoke('track-save-as', { ...reference, reveal: true })).toMatchObject({ ok: false })
    expect(fs.existsSync(destination)).toBe(false)
    expect(h.shell.showItemInFolder).not.toHaveBeenCalled()
    expect(await h.invoke('track-save-as', { ...reference, reveal: true })).toMatchObject({ ok: true, filePath: destination })
    expect(h.shell.showItemInFolder).toHaveBeenCalledExactlyOnceWith(destination)
    const reopened = createMusicStorage(h.root, { musicRoot: path.join(h.root, '音乐') })
    expect(await reopened.savedCopy(item.track)).toBe(destination)
    expect(await h.invoke('track-local-file', { sessionId: 'search', index: 0 })).toMatchObject({ available: true })
    expect(await h.invoke('track-reveal', reference)).toMatchObject({ ok: true })
    expect(h.shell.showItemInFolder).toHaveBeenLastCalledWith(destination)
    expect(h.store.get(item.id)).toEqual(item)
    expect(h.store.exportLinks()).toEqual(before)
    expect((await h.invoke('favorites-play', { id: item.id })).track.preview).toBe(true)
    fs.writeFileSync(destination, 'different file')
    expect(await h.invoke('track-local-file', reference)).toMatchObject({ available: false })
    expect(await h.invoke('track-reveal', reference)).toMatchObject({ ok: false })
    expect(h.shell.showItemInFolder).toHaveBeenCalledTimes(2)
    expect(h.fetchAudio).toHaveBeenCalledTimes(2)
  }))
  it('resolves a linked favorite to a complete search download of the same track only', () => withLibrary(async h => {
    const { item } = await h.invoke('favorites-add', { sessionId: 'search', index: 0 })
    const filePath = path.join(h.root, 'search-result.mp3')
    fs.writeFileSync(filePath, Buffer.alloc(2048))
    const downloads = h.sessions.get('search').downloads
    downloads.set(1, { ...item.track, id: 'other', filePath })
    expect(await h.invoke('track-local-file', { favoriteId: item.id })).toMatchObject({ available: false })
    downloads.set(0, { ...item.track, filePath })
    expect(await h.invoke('track-reveal', { favoriteId: item.id })).toMatchObject({ ok: true })
    expect(h.shell.showItemInFolder).toHaveBeenCalledExactlyOnceWith(filePath)
    const cached = h.storage.searchFile(item.track, item.track.title)
    fs.mkdirSync(path.dirname(cached), { recursive: true })
    fs.renameSync(filePath, cached)
    h.sessions.clear()
    expect(await h.invoke('track-reveal', { favoriteId: item.id })).toMatchObject({ ok: true })
    expect(h.shell.showItemInFolder).toHaveBeenLastCalledWith(cached)
    expect(h.fetchAudio).not.toHaveBeenCalled()
  }))
  it('deduplicates concurrent additions, persists categories, and downloads only on explicit save-as', () => withLibrary(async h => {
    const first = h.invoke('favorites-add', { sessionId: 'search', index: 0 })
    const battle = h.store.createCollection('战斗类')
    const duplicate = h.invoke('favorites-add', { sessionId: 'search', index: 0, collectionId: battle.id })
    const result = await first; await duplicate
    expect(result.ok).toBe(true)
    expect(h.fetchAudio).not.toHaveBeenCalled()
    const reopened = createMusicFavorites(h.root)
    expect(reopened.list().items).toHaveLength(1)
    const item = reopened.get(result.item.id)
    expect(item.collectionId).toBe(battle.id)
    expect(item.track.filePath).toBeUndefined()
    const destination = path.join(h.root, 'second copy.mp3')
    h.dialog.showSaveDialog.mockResolvedValue({ canceled: false, filePath: destination })
    expect(await h.invoke('track-save-as', { favoriteId: item.id })).toMatchObject({ ok: true, filePath: destination })
    expect(fs.readFileSync(destination)).toEqual(Buffer.alloc(2048, 3))
    expect(h.store.get(item.id)).toEqual(item)
    h.dialog.showSaveDialog.mockResolvedValue({ canceled: true })
    expect(await h.invoke('track-save-as', { favoriteId: item.id })).toMatchObject({ canceled: true })
    expect(h.fetchAudio).toHaveBeenCalledOnce()
    h.store.complete(item.id, { ...item.track, filePath: destination })
    h.dialog.showSaveDialog.mockResolvedValue({ canceled: false, filePath: destination })
    expect(await h.invoke('track-save-as', { favoriteId: item.id })).toMatchObject({ ok: false, error: expect.stringContaining('原音乐文件会保留') })
  }))
  it('repairs a failed legacy favorite by keeping its address even when offline', () => withLibrary(async h => {
    const item = h.store.add(h.sessions.get('search').tracks[0])
    h.store.fail(item.id, 'timeout')
    expect(await h.invoke('favorites-add', { favoriteId: item.id })).toMatchObject({ ok: true, item: { id: item.id, status: 'linked' } })
    expect(h.fetchAudio).not.toHaveBeenCalled()
    await h.invoke('favorites-remove', { id: item.id })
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

  it('round-trips only portable links, preserves categories and merges with existing offline favorites', () => withLibrary(async h => {
    const track = h.sessions.get('search').tracks[0], group = h.store.createCollection('旅途')
    const original = path.join(h.root, 'private.mp3')
    fs.writeFileSync(original, Buffer.alloc(2048))
    const archived = { ...track, filePath: original, bytes: 2048, audioEvidence: { path: original } }
    h.store.complete(h.store.add(archived, group.id).id, archived, h.root)
    h.store.add({ id: 'private', provider: 'generated', title: '本地音频', filePath: original }, 'generated')
    h.store.add({ provider: 'mixkit', title: '来源页', sourceUrl: 'https://mixkit.co/free-stock-music/track/' }, group.id)
    const { bundle, skipped } = h.store.exportLinks()
    expect(skipped).toBe(1)
    expect(bundle.items).toHaveLength(2)
    expect(JSON.stringify(bundle)).not.toMatch(/filePath|bytes|audioEvidence|downloadRoot|private|本地音频/)
    const restored = createMusicFavorites(path.join(h.root, 'other-device')), sameName = restored.createCollection('旅途')
    expect(restored.importLinks(bundle)).toEqual({ added: 2, existing: 0 })
    expect(restored.list().items.every(item => item.status === 'linked' && item.collectionId === sameName.id)).toBe(true)
    expect(restored.importLinks(bundle)).toEqual({ added: 0, existing: 2 })
    const previous = h.store.list()
    expect(h.store.importLinks(restored.exportLinks().bundle)).toEqual({ added: 0, existing: 2 })
    expect(h.store.list()).toEqual(previous)
    expect(h.fetchAudio).not.toHaveBeenCalled()
  }))

  it('rejects invalid addresses before changing any local record and ignores injected local file fields', () => withLibrary(async h => {
    const track = h.sessions.get('search').tracks[0]
    h.store.add(track)
    const { bundle } = h.store.exportLinks(), original = h.store.list()
    for (const fields of [
      { audioUrl: 'file:///secret.wav' }, { sourceUrl: 'javascript:alert(1)' }, { id: 'C:\\cache\\audio.mp3' },
      { audioUrl: 'https://user:password@www.chosic.com/file.mp3' }, { audioUrl: 'https://localhost/audio.mp3' },
      { id: 'data:audio/mpeg;base64,YQ==' },
    ]) {
      const input = { ...bundle, items: [...bundle.items, { ...bundle.items[0], track: { ...track, ...fields } }] }
      expect(() => h.store.importLinks(input)).toThrow()
      expect(h.store.list()).toEqual(original)
    }
    const other = createMusicFavorites(path.join(h.root, 'other'))
    const row = bundle.items[0]
    other.importLinks({ ...bundle, items: [{ ...row, status: 'ready', track: { ...row.track, filePath: 'private.wav', bytes: 2048 } }] })
    expect(other.list().items[0]).toMatchObject({ status: 'linked', track })
    expect(other.list().items[0].track.filePath).toBeUndefined()
  }))
  it('retains the public source page for each track when preview addresses contain credentials', () => withLibrary(async h => {
    const sourceUrl = 'https://mixkit.co/free-stock-music/discover/piano/'
    for (const n of [1, 2]) {
      const audioUrl = `https://assets.mixkit.co/audio/${n}.mp3?X-Amz-Signature=secret`
      h.store.add({ provider: 'mixkit', title: 'Piano', id: audioUrl, audioUrl, sourceUrl })
    }
    const { bundle, skipped } = h.store.exportLinks()
    expect(skipped).toBe(0)
    expect(JSON.stringify(bundle)).not.toMatch(/audioUrl|Signature|secret/)
    expect(bundle.items.every(item => item.track.sourceUrl === sourceUrl)).toBe(true)
    expect(new Set(bundle.items.map(item => item.track.id)).size).toBe(2)
    const other = createMusicFavorites(path.join(h.root, 'other'))
    expect(other.importLinks(bundle)).toEqual({ added: 2, existing: 0 })
    expect(h.store.importLinks(other.exportLinks().bundle)).toEqual({ added: 0, existing: 2 })
  }))
})
