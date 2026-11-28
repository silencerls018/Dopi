const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { favoriteKey } = require('./music-favorites')

const listeningId = track => track.favoriteId || favoriteKey(track)

function createMusicListening(root) {
  const filename = path.join(root, 'music-listening.json')
  function list() {
    try {
      const data = JSON.parse(fs.readFileSync(filename, 'utf8'))
      if (data.version !== 1 || !data.entries || typeof data.entries !== 'object' || Array.isArray(data.entries) ||
        Object.entries(data.entries).some(([id, time]) => !/^[a-f0-9]{24}$/.test(id) || typeof time !== 'string' || !Number.isFinite(Date.parse(time)))) throw new Error('invalid')
      return data.entries
    } catch (error) {
      if (error.code === 'ENOENT') return {}
      throw new Error('已听记录无法读取，原文件已保留。', { cause: error })
    }
  }
  function mark(id) {
    if (!/^[a-f0-9]{24}$/.test(id)) throw new Error('无效的音乐记录。')
    const entries = list()
    if (!entries[id]) {
      entries[id] = new Date().toISOString()
      fs.mkdirSync(root, { recursive: true })
      const temporary = `${filename}.${randomUUID()}.tmp`
      try {
        fs.writeFileSync(temporary, JSON.stringify({ version: 1, entries }), 'utf8')
        fs.renameSync(temporary, filename)
      } finally { if (fs.existsSync(temporary)) fs.unlinkSync(temporary) }
    }
    return { id, listenedAt: entries[id] }
  }
  return { list, mark }
}

function registerListeningActions({ ipcMain, store, sessions, favorites }) {
  ipcMain.handle('music:listening-list', () => {
    try { return { ok: true, entries: store.list() } }
    catch (error) { return { ok: false, error: error.message } }
  })
  ipcMain.handle('music:listening-mark', (_event, input) => {
    try {
      const track = input?.favoriteId ? favorites.get(input.favoriteId)?.track
        : Number.isInteger(input?.index) ? sessions.get(input.sessionId)?.tracks[input.index] : null
      if (!track) throw new Error('请重新选择音乐。')
      return { ok: true, ...store.mark(input.favoriteId || listeningId(track)) }
    } catch (error) { return { ok: false, error: error.message || '已听标记保存失败。' } }
  })
}

module.exports = { createMusicListening, registerListeningActions, listeningId }
