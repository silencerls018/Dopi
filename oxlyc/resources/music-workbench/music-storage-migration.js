const fs = require('node:fs/promises')
const { createReadStream, constants } = require('node:fs')
const { createHash } = require('node:crypto')
const path = require('node:path')

function inside(root, filename) {
  const relative = path.relative(path.resolve(root), path.resolve(filename))
  return relative && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)
}
async function digest(filename) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(filename)) hash.update(chunk)
  return hash.digest('hex')
}
async function copyVerified(source, directory) {
  const hash = await digest(source), parsed = path.parse(source)
  await fs.mkdir(directory, { recursive: true })
  for (let index = 0; index < 100; index++) {
    const suffix = index ? `-${hash.slice(0, 12)}${index > 1 ? `-${index}` : ''}` : ''
    const destination = path.join(directory, `${parsed.name}${suffix}${parsed.ext}`)
    try { await fs.copyFile(source, destination, constants.COPYFILE_EXCL) }
    catch (error) { if (error.code !== 'EEXIST') throw error }
    if (await digest(destination) === hash) return destination
    // Never overwrite an unrelated file, including an incomplete copy from a prior crash.
  }
  throw new Error('目标文件重名过多，原文件已保留。')
}

async function migrateMusicStorage({ dataRoot, storage, store }) {
  const snapshot = await storage.capture()
  const result = { copied: 0, updated: 0, skipped: 0, failed: 0, errors: [] }
  if (snapshot.mode !== 'system') return { ...result, skippedCustom: true }
  const records = store.list()
  for (const item of records.items) {
    const source = item.track?.filePath
    if (item.status !== 'ready' || !source || !path.isAbsolute(source) || inside(snapshot.root, source)) continue
    const generated = item.track.provider === 'generated'
    const owned = generated || [path.join(dataRoot, 'favorites'), path.join(dataRoot, '音乐'),
      ...(item.downloadRoot ? [path.join(item.downloadRoot, '收藏音乐')] : [])].some(root => inside(root, source))
    if (!owned) continue
    try {
      const collection = records.collections.find(collection => collection.id === item.collectionId)
      const directory = generated ? storage.directory('generated-music', snapshot) : storage.favoriteDirectory(snapshot, collection)
      const destination = await copyVerified(source, directory)
      result.copied++
      // A settings change during a large copy should only leave a safe extra copy.
      const current = await storage.capture()
      const moved = current.mode === snapshot.mode && current.root === snapshot.root && store.relocate(item.id,
        { filePath: source, collectionId: item.collectionId }, destination, generated ? undefined : snapshot.root)
      if (moved) result.updated++
      else result.skipped++
    } catch (error) {
      result.failed++
      result.errors.push({ id: item.id, source, error: error.message })
    }
  }
  return result
}
module.exports = { migrateMusicStorage }
