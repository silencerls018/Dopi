const fs = require('node:fs/promises')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { pathToFileURL } = require('node:url')
const { createLocalMusicResolver } = require('./music-local')

function registerFavoriteActions({ ipcMain, dialog, shell, store, storage, sessions, fetchAudio, safeName, emit }) {
  let playingSession
  const relocations = new Map()
  function collectionFor(item) { return store.list().collections.find(group => group.id === item.collectionId) }
  function settleLocation(id) {
    const operation = Promise.resolve(relocations.get(id)).catch(() => {}).then(async () => {
      const item = store.get(id)
      // Only files downloaded by this workbench are managed here. AI originals stay in AI生成.
      if (!item?.downloadRoot || item.status !== 'ready' || item.track.provider === 'generated') return item
      const directory = storage.favoriteDirectory({ root: item.downloadRoot }, collectionFor(item))
      const source = item.track.filePath, destination = path.join(directory, path.basename(source))
      if (path.resolve(source) === path.resolve(destination) || !await existing(source)) return item
      const managed = path.relative(storage.directory('favorites', { root: item.downloadRoot }), source)
      if (managed.startsWith('..') || path.isAbsolute(managed)) return item
      await fs.mkdir(directory, { recursive: true })
      await fs.copyFile(source, destination)
      const saved = store.complete(id, { ...item.track, filePath: destination, fileUrl: pathToFileURL(destination).href })
      // Metadata succeeds before removing the old managed copy; a playing file may remain until Windows releases it.
      const referenced = store.list().items.some(other => other.id !== id && other.track.filePath === source)
      if (saved && !referenced) await fs.unlink(source).catch(() => {})
      return saved
    }).finally(() => { if (relocations.get(id) === operation) relocations.delete(id) })
    relocations.set(id, operation); return operation
  }
  async function existing(filePath) {
    if (!filePath) return false
    try { return (await fs.stat(filePath)).isFile() } catch { return false }
  }
  function lookup(input) {
    if (input?.favoriteId) {
      const item = store.get(input.favoriteId)
      if (!item) throw new Error('这首音乐已不在收藏中。')
      return item.track
    }
    const session = sessions.get(input?.sessionId)
    if (!session || !Number.isInteger(input.index) || !session.tracks[input.index]) throw new Error('请重新选择音乐。')
    return session.downloads.get(input.index) || session.tracks[input.index]
  }
  async function saveFile(track, destination) {
    const temporary = `${destination}.${randomUUID()}.part`
    await fs.mkdir(path.dirname(destination), { recursive: true })
    try {
      if (await existing(track.filePath)) await fs.copyFile(track.filePath, temporary)
      else {
        if (!track.audioUrl) throw new Error('原音频文件已不在保存位置，请恢复文件后再试。')
        const response = await fetchAudio(track, { signal: AbortSignal.timeout(210000) })
        if (!response.ok) throw new Error(`下载失败（${response.status}），可以重试或打开来源页。`)
        const bytes = Buffer.from(await response.arrayBuffer())
        if (bytes.length < 1024) throw new Error('下载的音频文件不完整，请重试。')
        await fs.writeFile(temporary, bytes)
      }
      await fs.rename(temporary, destination)
      return { ...track, filePath: destination, fileUrl: pathToFileURL(destination).href, bytes: (await fs.stat(destination)).size }
    } finally { await fs.unlink(temporary).catch(() => {}) }
  }
  function handle(name, action) {
    ipcMain.handle(name, async (_event, input) => {
      try { return await action(input) }
      catch (error) { return { ok: false, error: error.message || '操作失败，请重试。' } }
    })
  }
  handle('music:track-local-file', async input => ({ ok: true, available: await existing(lookup(input).filePath) }))
  handle('music:track-reveal', async input => {
    const track = lookup(input)
    if (!track.filePath) throw new Error('这首音乐还没有下载到本地。')
    if (!await existing(track.filePath)) throw new Error('本地文件已不在原位置，请重新下载或恢复文件。')
    await shell.showItemInFolder(track.filePath)
    return { ok: true }
  })
  handle('music:favorites-list', async () => {
    const data = store.list()
    await Promise.all(data.items.map(async item => {
      if (item.status === 'ready' && !await existing(item.track.filePath)) {
        item.status = 'missing'
        item.error = item.track.audioUrl || item.track.sourceUrl ? '本地文件已不在原位置，可保存音乐地址。' : '原音频文件已不在保存位置，请恢复文件。'
      }
    }))
    return { ok: true, ...data, downloading: [] }
  })
  handle('music:favorites-create', input => ({ ok: true, collection: store.createCollection(input?.name) }))
  handle('music:favorites-delete-collection', async input => {
    const affected = store.list().items.filter(item => item.collectionId === input?.id && item.downloadRoot).map(item => item.id)
    const result = store.removeCollection(input?.id)
    const settled = await Promise.allSettled(affected.map(id => settleLocation(id)))
    if (settled.some(item => item.status === 'rejected')) result.warning = '分类已删除，部分音频文件仍在原文件夹，收藏仍可使用。'
    emit(); return { ok: true, ...result }
  })
  handle('music:favorites-move', async input => {
    if (!store.move(input.id, input.collectionId)) throw new Error('收藏已不存在。')
    await settleLocation(input.id)
    emit(); return { ok: true }
  })
  handle('music:favorites-remove', input => { store.remove(input.id); emit(); return { ok: true } })
  handle('music:favorites-add', async input => {
    const track = lookup(input)
    if ((!track.audioUrl && !track.sourceUrl || ['local', 'generated'].includes(track.provider)) && !await existing(track.filePath)) {
      throw new Error('原音频文件已不在保存位置，请恢复文件后再试。')
    }
    const item = store.add(track, input.collectionId || 'default', input.favoriteId)
    const saved = item.downloadRoot ? await settleLocation(item.id) : item
    emit()
    return { ok: true, item: saved }
  })
  handle('music:track-save-as', async input => {
    const track = lookup(input)
    const extension = track.filePath ? path.extname(track.filePath) || '.mp3' : '.mp3'
    const result = await dialog.showSaveDialog({ title: '音乐另存为', defaultPath: `${safeName(track.title)}${extension}`, filters: [{ name: '音频', extensions: [extension.slice(1)] }] })
    if (result.canceled || !result.filePath) return { ok: false, canceled: true }
    const normalize = value => process.platform === 'win32' ? path.resolve(value).toLowerCase() : path.resolve(value)
    const protectedFiles = [track.filePath, ...store.list().items.map(item => item.track.filePath)].filter(Boolean)
    if (protectedFiles.some(filePath => normalize(filePath) === normalize(result.filePath))) throw new Error('请另选文件名或位置，原音乐文件会保留。')
    await saveFile(track, result.filePath)
    return { ok: true, filePath: result.filePath }
  })
  handle('music:favorites-play', async input => {
    const items = store.list().items.filter(item => !input.collectionId || input.collectionId === 'all' || item.collectionId === input.collectionId)
    const index = items.findIndex(item => item.id === input.id)
    if (index < 0) throw new Error('这首音乐不在当前列表中。')
    const tracks = items.map(item => ({ ...item.track, favoriteId: item.id }))
    const downloads = new Map()
    // The queue is already a snapshot of the favorites store. Avoid rereading
    // the entire index for each track in a large collection.
    const snapshot = new Map(items.map(item => [item.id, item]))
    const resolveLocalMusic = createLocalMusicResolver(snapshot)
    await Promise.all(tracks.map(async (track, index) => {
      if (!track.filePath) return
      const local = await resolveLocalMusic(track)
      if (local) downloads.set(index, local)
    }))
    if (!downloads.has(index) && !tracks[index].audioUrl) throw new Error(tracks[index].sourceUrl ? '请打开来源页试听。' : '原音频文件已不在保存位置，请恢复文件。')
    if (playingSession) sessions.delete(playingSession)
    const id = `favorites-${randomUUID()}`; playingSession = id
    sessions.set(id, { id, provider: 'all', tracks, downloads, pendingDownloads: new Map(), unavailable: new Map(), index, moving: false,
      input: { previewOnly: true, minDuration: 1, maxDuration: 600 }, previewOnly: true, trace: [], sources: [], rounds: 1 })
    const track = downloads.get(index) || { ...tracks[index], fileUrl: `music-preview://track/${id}/${index}`, preview: true }
    return { ok: true, sessionId: id, index, total: tracks.length, track, results: tracks.map((track, index) => ({ ...track, index })) }
  })
  return { lookupTrack: lookup }
}
module.exports = { registerFavoriteActions }
