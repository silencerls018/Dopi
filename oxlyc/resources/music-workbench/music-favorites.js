const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { historyTrack } = require('./search-history')
const { favoriteKey, portableTrack, normalizeLinkBundle, mergeFavoriteRecords } = require('./favorite-links')

function createMusicFavorites(root) {
  const filename = path.join(root, 'music-favorites.json')
  function read() {
    try {
      const data = JSON.parse(fs.readFileSync(filename, 'utf8'))
      if (data.version !== 1 || !Array.isArray(data.items) || !Array.isArray(data.collections) || !data.collections.some(item => item.id === 'default')) throw new Error('invalid')
      if (!data.collections.some(item => item.id === 'generated')) data.collections.push({ id: 'generated', name: 'AI 生成' })
      return data
    } catch (error) {
      if (error.code === 'ENOENT') return { version: 1, collections: [{ id: 'default', name: '默认收藏' }, { id: 'generated', name: 'AI 生成' }], items: [] }
      throw new Error('收藏记录无法读取，原文件已保留。', { cause: error })
    }
  }
  function write(data) {
    fs.mkdirSync(root, { recursive: true })
    const temporary = `${filename}.${randomUUID()}.tmp`
    try { fs.writeFileSync(temporary, JSON.stringify(data), 'utf8'); fs.renameSync(temporary, filename) }
    finally { if (fs.existsSync(temporary)) fs.unlinkSync(temporary) }
  }
  function collection(data, id) {
    if (!data.collections.some(item => item.id === id)) throw new Error('收藏分类已不存在，请重新选择。')
  }
  function edit(id, change) {
    const data = read(), item = data.items.find(item => item.id === id)
    if (!item) return null // Removing a pending favorite must not be undone by its download.
    change(item, data); write(data); return item
  }
  return {
    list: read,
    get: id => read().items.find(item => item.id === id),
    exportLinks() {
      const data = read(), items = []
      for (const item of data.items) {
        const track = portableTrack(item.track, { salvage: true })
        if (track) items.push({ collectionId: item.collectionId, createdAt: item.createdAt, track })
      }
      return { bundle: normalizeLinkBundle({ ...data, items }), skipped: data.items.length - items.length }
    },
    importLinks(input) {
      const incoming = normalizeLinkBundle(input)
      const data = read()
      const { collections, items, added, existing } = mergeFavoriteRecords(data, incoming)
      if (collections.length || added) {
        data.collections = data.collections.concat(collections)
        data.items = items.map(item => ({ ...item, id: favoriteKey(item.track), status: 'linked' })).concat(data.items)
        write(data)
      }
      return { added, existing }
    },
    add(track, collectionId = 'default', favoriteId) {
      const data = read(); collection(data, collectionId)
      const id = favoriteId || favoriteKey(track)
      let item = data.items.find(item => item.id === id)
      if (!item) {
        if (favoriteId) throw new Error('这首音乐已不在收藏中。')
        item = { id, createdAt: new Date().toISOString() }
        data.items.unshift(item)
      }
      item.collectionId = collectionId
      // Keep previously downloaded favorites available offline.
      if (item.status !== 'ready' || !item.track?.filePath || !fs.existsSync(item.track.filePath)) {
        item.track = historyTrack(track)
        if (!['local', 'generated'].includes(track.provider) && (track.audioUrl || track.sourceUrl)) {
          item.status = 'linked'
          delete item.track.filePath
          delete item.track.bytes
          delete item.track.audioEvidence
          delete item.downloadRoot
        } else if (track.filePath) item.status = 'ready'
        else throw new Error('这首音乐没有可收藏的地址或本地文件。')
        delete item.error
      }
      write(data); return item
    },
    complete: (id, track, downloadRoot) => edit(id, item => {
      item.status = 'ready'; item.track = historyTrack(track); delete item.error
      if (downloadRoot) item.downloadRoot = downloadRoot
    }),
    relocate(id, expected, filePath, downloadRoot) {
      const data = read(), item = data.items.find(item => item.id === id)
      // Copying is asynchronous: never undo deletion, a new download, or category changes.
      if (!item || item.status !== 'ready' || item.track.filePath !== expected.filePath || item.collectionId !== expected.collectionId) return null
      item.track.filePath = filePath
      if (downloadRoot) item.downloadRoot = downloadRoot
      write(data)
      return item
    },
    fail: (id, error) => edit(id, item => { item.status = 'failed'; item.error = error }),
    move: (id, collectionId) => edit(id, (item, data) => { collection(data, collectionId); item.collectionId = collectionId }),
    remove(id) { const data = read(); data.items = data.items.filter(item => item.id !== id); write(data) },
    removeCollection(id) {
      if (['all', 'default', 'generated'].includes(id)) throw new Error('系统分类不能删除。')
      const data = read(); collection(data, id)
      let moved = 0
      for (const item of data.items) {
        if (item.collectionId === id) { item.collectionId = 'default'; moved++ }
      }
      data.collections = data.collections.filter(item => item.id !== id)
      // Move the records and remove the category in one atomic metadata update.
      // Pending downloads complete against the same item IDs without restoring the category.
      write(data)
      return { collectionId: id, moved }
    },
    createCollection(rawName) {
      const name = typeof rawName === 'string' ? rawName.trim() : ''
      if (!name || name.length > 40) throw new Error('分类名称请输入 1–40 个字。')
      const data = read()
      if (data.collections.some(item => item.name.toLowerCase() === name.toLowerCase())) throw new Error('已存在同名分类。')
      const item = { id: randomUUID(), name }; data.collections.push(item); write(data); return item
    },
  }
}
module.exports = { createMusicFavorites, favoriteKey }
