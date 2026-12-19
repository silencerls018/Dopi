const fs = require('node:fs/promises')
const { constants, createReadStream } = require('node:fs')
const { createHash } = require('node:crypto')
const path = require('node:path')
const { isAudio, localPath } = require('./library')

const messages = {
  invalid: ['请选择有效的本地音频文件。', 'Choose a valid local audio file.'],
  changed: ['文件已更改或不可用，请刷新列表后重试。', 'File changed or unavailable. Refresh the list and try again.'],
  name: ['请输入有效的文件名，不包含路径或扩展名。', 'Enter a valid file name without a path or extension.'],
  folder: ['请选择可用的本地文件夹。', 'Choose an available local folder.'],
  EEXIST: ['目标已有同名文件，未覆盖。', 'A file already exists at the destination. Nothing was overwritten.'],
  ENOSPC: ['目标磁盘空间不足。', 'Not enough disk space at the destination.'],
  trash: ['移到回收站失败，未尝试永久删除。', 'Could not move to Trash. No permanent deletion was attempted.'],
  incomplete: ['已创建目标文件，但移动未完成，请检查两处文件。', 'Destination created, but the move was incomplete. Check both locations.'],
  failed: ['操作失败，请检查文件占用和访问权限。', 'File operation failed. Check file locks and permissions.'],
}
function message(code, en) {
  return (Object.hasOwn(messages, code) ? messages[code] : messages.failed)[en ? 1 : 0]
}
function fail(code) { throw Object.assign(new Error(code), { code }) }
const cancelled = () => ({ ok: false, cancelled: true })
const stat = file => fs.lstat(file, { bigint: true })
const sameFile = (a, b) => a.dev === b.dev && a.ino === b.ino && a.birthtimeNs === b.birthtimeNs
const sameContent = (a, b) => sameFile(a, b) && a.size === b.size && a.mtimeNs === b.mtimeNs
const local = value => localPath(value) && !value.split(/[\\/]/).includes('..')

async function snapshot(paths) {
  if (!Array.isArray(paths) || !paths.length || paths.some(file => !local(file) || !isAudio(file))) fail('invalid')
  const items = [], folders = new Set()
  for (const file of new Set(paths.map(value => path.resolve(value)))) {
    const parent = path.dirname(file)
    if (!folders.has(parent)) {
      const folder = await stat(parent).catch(() => null)
      if (!folder?.isDirectory()) fail('folder')
      folders.add(parent)
    }
    const info = await stat(file).catch(() => null)
    if (!info?.isFile() || info.nlink !== 1n || !info.size) fail('changed')
    items.push({ file, info })
  }
  return items
}

// Recheck identity after the user closes a native dialog and before each mutation.
async function unchanged({ file, info }) {
  const now = await stat(file).catch(() => null)
  if (!now?.isFile() || !sameContent(info, now) || info.ctimeNs !== now.ctimeNs || now.nlink !== 1n) fail('changed')
}

async function batch(items, en, operation) {
  const changed = []
  let reason
  for (const item of items) {
    try {
      await unchanged(item)
      const to = await operation(item)
      if (to !== item.file) changed.push(to ? { from: item.file, to } : { from: item.file })
    } catch (error) { reason ||= message(error?.code, en) }
  }
  if (!reason) return { ok: true, changed }
  const count = changed.length ? (en ? changed.length + ' of ' + items.length + ' completed. ' : '已完成 ' + changed.length + '/' + items.length + '。') : ''
  return { ok: false, changed, error: count + reason }
}

async function digest(file) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  return hash.digest('hex')
}

async function transfer(item, to, move) {
  const { file, info } = item
  if (!move) {
    await fs.copyFile(file, to, constants.COPYFILE_EXCL)
    return to
  }
  // A plain rename may clobber a concurrent writer. Reserve the new name
  // exclusively first, using a hard link where possible to avoid a large copy.
  let linked = true
  try { await fs.link(file, to) }
  catch (error) {
    if (!['EXDEV', 'EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EINVAL'].includes(error.code)) throw error
    linked = false
    await fs.copyFile(file, to, constants.COPYFILE_EXCL)
  }
  try {
    const dest = await stat(to)
    if (!dest.isFile() || dest.size !== info.size) fail('changed')
    if (linked) {
      if (!sameContent(info, dest)) fail('changed')
    } else {
      const [sourceHash, targetHash] = await Promise.all([digest(file), digest(to)])
      if (sourceHash !== targetHash) fail('changed')
    }
    const [source, target] = await Promise.all([stat(file), stat(to)])
    const links = linked ? 2n : 1n
    if (!source.isFile() || !target.isFile() || source.nlink !== links || target.nlink !== links ||
      !sameContent(info, source) || !sameContent(dest, target)) fail('changed')
    await fs.unlink(file)
  } catch {
    // A locked source can prevent unlink on Windows. Only undo a new hard
    // link if both names still designate exactly the original file.
    if (linked) {
      const [source, target] = await Promise.all([stat(file), stat(to)]).catch(() => [])
      if (source?.isFile() && target?.isFile() && source.nlink === 2n && target.nlink === 2n &&
        sameFile(info, source) && sameFile(info, target) && await fs.unlink(to).then(() => true, () => false)) fail('failed')
    }
    fail('incomplete')
  }
  return to
}

function validName(name) {
  return typeof name === 'string' && !!name.trim() && !/[<>:"/\\|?*]|[^\x20-\uFFFF]/.test(name)
    && !/[. ]$/.test(name) && !/^(?:con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³])(?:[ .]|$)/i.test(name.trim())
}
function renamedPath(file, name) {
  if (!validName(name)) fail('name')
  const base = name.trim() + path.extname(file)
  if (Buffer.byteLength(base) > 255) fail('name')
  return path.join(path.dirname(file), base)
}

async function transferBatch(items, destination, move, en, confirmMove) {
  if (!local(destination)) fail('folder')
  const folder = path.resolve(destination)
  const root = await stat(folder).catch(() => null)
  if (!root?.isDirectory()) fail('folder')
  if (move && confirmMove && !await confirmMove()) return cancelled()
  return batch(items, en, async item => {
    if (!sameFile(root, await stat(folder))) fail('folder')
    return transfer(item, path.join(folder, path.basename(item.file)), move)
  })
}

async function transferAudioFiles(paths, destination, move, language, confirmMove) {
  const en = language === 'en'
  try { return await transferBatch(await snapshot(paths), destination, move === true, en, confirmMove) }
  catch (error) { return { ok: false, error: message(error?.code, en) } }
}

function createFileActions({ dialog, shell, clipboard, player }) {
  return async (action, paths, options = {}) => {
    const en = options?.language === 'en'
    try {
      const items = await snapshot(paths)
      const count = items.length
      if (action === 'copy-path' || action === 'copy-name') {
        const values = items.map(({ file }) => action === 'copy-path' ? file : path.basename(file))
        clipboard.writeText(values.join(process.platform === 'win32' ? '\r\n' : '\n'))
        return { ok: true }
      }
      if (action === 'trash') {
        const label = en ? 'Move to Trash' : '移到回收站'
        const { response } = await dialog.showMessageBox(player, {
          type: 'warning', title: label, buttons: [en ? 'Cancel' : '取消', label], defaultId: 0, cancelId: 0,
          message: en ? 'Move ' + count + ' audio file(s) to Trash?' : '将 ' + count + ' 个音频文件移到回收站？',
          detail: items.slice(0, 10).map(({ file }) => path.basename(file)).join('\n') +
            (count > 10 ? '\n… +' + (count - 10) : '') + '\n\n' +
            (en ? 'This removes the original files from their folders.' : '原文件会从所在文件夹移走。如只想隐藏条目，请使用“从列表移除”。'),
        })
        if (response !== 1 || player?.isDestroyed?.()) return cancelled()
        return await batch(items, en, async ({ file }) => {
          try { await shell.trashItem(file) } catch { fail('trash') }
        })
      }
      if (action === 'copy-to' || action === 'move-to') {
        const move = action === 'move-to'
        const selected = await dialog.showOpenDialog(player, {
          title: move ? (en ? 'Move to folder' : '移动到文件夹') : (en ? 'Copy to folder' : '复制到文件夹'),
          properties: ['openDirectory', 'createDirectory'],
        })
        if (selected.canceled || !selected.filePaths[0] || player?.isDestroyed?.()) return cancelled()
        return await transferBatch(items, selected.filePaths[0], move, en)
      }
      if (count !== 1) fail('invalid')
      const { file, info } = items[0]
      if (action === 'rename') {
        const to = renamedPath(file, options?.name)
        if (to === file) return { ok: true, changed: [] }
        return await batch(items, en, item => transfer(item, to, true))
      }
      if (action === 'properties') {
        const locale = en ? 'en-US' : 'zh-CN'
        const detail = [file, path.extname(file).slice(1).toUpperCase() + ' · ' + info.size.toLocaleString(locale) + (en ? ' bytes' : ' 字节'),
          (en ? 'Modified  ' : '修改时间  ') + info.mtime.toLocaleString(locale)].join('\n')
        const { response } = await dialog.showMessageBox(player, {
          type: 'info', title: en ? 'File properties' : '文件属性', message: path.basename(file), detail,
          buttons: en ? ['Close', 'Copy details'] : ['关闭', '复制信息'], defaultId: 0, cancelId: 0,
        })
        if (response === 1) clipboard.writeText(detail)
        return { ok: true }
      }
      fail('invalid')
    } catch (error) { return { ok: false, error: message(error?.code, en) } }
  }
}

module.exports = { createFileActions, transferAudioFiles, validName }
