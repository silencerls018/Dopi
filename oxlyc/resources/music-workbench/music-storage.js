const fs = require('node:fs')
const path = require('node:path')
const { randomUUID, createHash } = require('node:crypto')

function createMusicStorage(dataRoot, { musicRoot } = {}) {
  if (typeof musicRoot !== 'string' || !path.isAbsolute(musicRoot)) throw new Error('系统音乐目录不可用。')
  const config = path.join(dataRoot, 'music-storage.json')
  function view() {
    let customRoot
    try {
      const saved = JSON.parse(fs.readFileSync(config, 'utf8')).root
      if (typeof saved === 'string' && path.isAbsolute(saved)) customRoot = saved
    } catch { /* No custom directory configured. */ }
    if (customRoot) return { root: customRoot, isDefault: false, mode: 'custom' }
    return { root: musicRoot, isDefault: true, mode: 'system' }
  }
  async function capture() {
    // A later settings change must not redirect an in-flight download or paid generation.
    return Object.freeze(view())
  }
  function reset() {
    try { fs.unlinkSync(config) } catch (error) { if (error.code !== 'ENOENT') throw error }
    return capture()
  }
  function directory(name, snapshot = view()) {
    if (name === 'searched-music' || name === 'adopted-music') return path.join(dataRoot, name)
    const folders = { 'generated-music': ['AI生成'], favorites: ['收藏音乐'] }
    if (!folders[name]) throw new Error('未知的音乐文件夹。')
    return path.join(snapshot.root, ...folders[name])
  }
  function favoriteDirectory(snapshot, collection) {
    const root = directory('favorites', snapshot)
    if (!collection || collection.id === 'default') return root
    const original = collection.name
    let folder = [...original].map(character => character.charCodeAt(0) < 32 ? '_' : character).join('')
      .replace(/[<>:"/\\|?*]/g, '_').replace(/[. ]+$/g, '').trim()
    if (!folder || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(folder)) folder = '分类'
    // Distinguish names which Windows sanitizes to the same directory.
    if (folder !== original) folder += `-${createFolderId(collection.id)}`
    return path.join(root, folder)
  }
  function save(root) {
    if (typeof root !== 'string' || !path.isAbsolute(root)) throw new Error('请选择完整的文件夹路径。')
    root = path.resolve(root)
    fs.mkdirSync(root, { recursive: true })
    const probe = path.join(root, `.oxlyc-write-check-${randomUUID()}`)
    try { fs.writeFileSync(probe, '', { flag: 'wx' }) }
    catch { throw new Error('这个文件夹无法写入，请选择其他位置。') }
    finally { if (fs.existsSync(probe)) fs.unlinkSync(probe) }
    fs.mkdirSync(dataRoot, { recursive: true })
    const temporary = `${config}.${randomUUID()}.tmp`
    try {
      fs.writeFileSync(temporary, JSON.stringify({ root }), 'utf8')
      fs.renameSync(temporary, config)
    } finally { if (fs.existsSync(temporary)) fs.unlinkSync(temporary) }
    return view()
  }
  return { view, capture, save, reset, directory, favoriteDirectory }
}
const createFolderId = id => createHash('sha256').update(String(id)).digest('hex').slice(0, 8)
module.exports = { createMusicStorage }
