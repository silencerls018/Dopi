const fs = require('node:fs/promises')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { pathToFileURL } = require('node:url')
const { inspectAudio } = require('./audio-evidence')
const { createLocalMusicResolver } = require('./music-local')

function registerFavoriteActions({ ipcMain, dialog, shell, store, storage, sessions, fetchAudio, safeName, emit }) {
  const pending = new Map()
  const resolveLocalMusic = createLocalMusicResolver(store)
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
        item.status = 'missing'; item.error = item.track.audioUrl ? '本地文件已不在原位置，可重新下载。' : '原音频文件已不在保存位置，请恢复文件。'
      }
    }))
    return { ok: true, ...data, downloading: [...pending.keys()] }
  })
  handle('music:favorites-create', input => ({ ok: true, collection: store.createCollection(input?.name) }))
  handle('music:favorites-delete-collection', async input => {
    const affected = store.list().items.filter(item => item.collectionId === input?.id).map(item => item.id)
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
    const location = storage.capture()
    const track = lookup(input), item = store.add(track, input.collectionId || 'default')
    emit()
    if (item.status === 'ready' && await existing(item.track.filePath)) {
      const saved = await settleLocation(item.id); emit(); return { ok: true, item: saved }
    }
    if (!pending.has(item.id)) {
      const operation = (async () => {
        try {
          const extension = track.provider === 'local' ? path.extname(track.filePath) || '.mp3' : '.mp3'
          const snapshot = await location
          const destination = path.join(storage.favoriteDirectory(snapshot, collectionFor(store.get(item.id) || item)), `${safeName(track.title)}-${item.id.slice(0, 12)}${extension}`)
          let downloaded = await saveFile(track, destination)
          if (!downloaded.duration) {
            const evidence = await inspectAudio(downloaded.filePath)
            downloaded = { ...downloaded, audioEvidence: evidence, duration: evidence.status === 'measured' ? evidence.duration : 0 }
          }
          const saved = store.complete(item.id, downloaded, snapshot.root)
          if (saved) return { ok: true, item: await settleLocation(item.id) }
          return { ok: false, removed: true }
        } catch (error) {
          const message = ['AbortError', 'TimeoutError'].includes(error.name) || /operation was aborted/i.test(error.message)
            ? '下载超时或中断，请点击「重新下载」。' : error.message
          store.fail(item.id, message)
          return { ok: false, recorded: true, error: `已加入收藏，但${message}` }
        }
      })().finally(() => { pending.delete(item.id); emit() })
      pending.set(item.id, operation)
      emit()
    }
    return pending.get(item.id)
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
    await Promise.all(tracks.map(async (track, index) => {
      const local = await resolveLocalMusic(track)
      if (local) downloads.set(index, local)
    }))
    if (!downloads.has(index) && !tracks[index].audioUrl) throw new Error('原音频文件已不在保存位置，请恢复文件。')
    if (playingSession) sessions.delete(playingSession)
    const id = `favorites-${randomUUID()}`; playingSession = id
    sessions.set(id, { id, provider: 'all', tracks, downloads, pendingDownloads: new Map(), unavailable: new Map(), index, moving: false,
      input: { previewOnly: true, minDuration: 1, maxDuration: 600 }, previewOnly: true, trace: [], sources: [], rounds: 1 })
    const track = downloads.get(index) || { ...tracks[index], fileUrl: `music-preview://track/${id}/${index}`, preview: true }
    return { ok: true, sessionId: id, index, total: tracks.length, track, results: tracks.map((track, index) => ({ ...track, index })) }
  })
}
module.exports = { registerFavoriteActions }
