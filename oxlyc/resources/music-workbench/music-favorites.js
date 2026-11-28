const fs = require('node:fs')
const path = require('node:path')
const { createHash, randomUUID } = require('node:crypto')
const { historyTrack } = require('./search-history')

function favoriteKey(track) {
  return createHash('sha256').update(`${track.provider}:${track.id || track.audioUrl || track.sourceUrl || track.filePath}`).digest('hex').slice(0, 24)
}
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
    add(track, collectionId = 'default') {
      const data = read(); collection(data, collectionId)
      const id = favoriteKey(track)
      let item = data.items.find(item => item.id === id)
      if (item) item.collectionId = collectionId
      else {
        item = { id, collectionId, createdAt: new Date().toISOString(), status: 'pending', track: historyTrack(track) }
        data.items.unshift(item)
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
