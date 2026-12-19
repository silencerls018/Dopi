const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { localPath } = require('./library')
const { validName } = require('./file-actions')
const fileClipboard = require('./file-clipboard')

const messages = {
  protected: ['不能更改磁盘根目录、系统文件夹或受保护的位置。', 'Cannot change a drive root, system folder or protected location.'],
  invalid: ['请选择有效的本地文件夹。', 'Choose a valid local folder.'],
  changed: ['文件夹已更改或不可用，请刷新后重试。', 'Folder changed or unavailable. Refresh and try again.'],
  name: ['请输入有效的文件夹名称。', 'Enter a valid folder name.'],
  EEXIST: ['已有同名文件或文件夹，未覆盖。', 'That name is already in use. Nothing was overwritten.'],
  trash: ['无法移到回收站，未尝试永久删除。', 'Could not move the folder to Trash. No permanent deletion was attempted.'],
  clipboard: ['无法使用系统剪贴板，请在文件管理器中操作。', 'Clipboard unavailable. Use the system file manager.'],
  paste: ['剪贴板中没有有效的本地文件夹路径。', 'No valid local folder path on the clipboard.'],
  busy: ['请等待当前操作完成。', 'Wait for the current operation to finish.'],
  failed: ['文件夹操作失败，请检查文件占用和访问权限。', 'Folder operation failed. Check file locks and permissions.'],
}
const fail = code => { throw Object.assign(new Error(code), { code }) }
const stat = dir => fs.lstat(dir, { bigint:true })
const windows = process.platform === 'win32'
const contains = (base, file) => {
  const part = path.relative(base, file)
  return !path.isAbsolute(part) && part !== '..' && !part.startsWith('..' + path.sep)
}
const systemTrees = windows
  ? [process.env.SystemRoot, process.env.ProgramData, process.env.ProgramFiles,
    process.env['ProgramFiles(x86)'], process.env.ProgramW6432].filter(localPath)
  : ['/Applications', '/System', '/Library', '/bin', '/sbin', '/usr', '/etc', '/dev', '/proc', '/sys',
    '/boot', '/run', '/root', '/lib', '/lib64', '/private/etc', '/var/lib']

function checkedPath(raw) {
  if (!localPath(raw) || raw.length > 32767 || /[\r\n]/.test(raw) || raw.split(/[\\/]/).includes('..')) fail('invalid')
  if (windows && raw.split(/[\\/]/).some(part => /[. ]$/.test(part))) fail('invalid')
  return path.resolve(raw)
}

function assertMutable(folder, protectedPaths) {
  const root = path.parse(folder).root
  if (folder === root || protectedPaths.some(file => contains(folder,file)) ||
      systemTrees.some(base => contains(base,folder) || contains(folder,base))) fail('protected')
  const parts = folder.slice(root.length).split(path.sep)
  if (windows) {
    if (/^(?:Windows(?:\.old)?|Boot|EFI|Recovery|Program Files(?: \(x86\))?|ProgramData|System Volume Information|\$.*)$/i.test(parts[0]) ||
        (/^Users$/i.test(parts[0]) && parts.length <= 2)) fail('protected')
  } else if (parts.length < 2 || (['Users','home','Volumes','media'].includes(parts[0]) && parts.length === 2)) fail('protected')
}

// Do not follow a symlink, junction, alias of a protected path, or a mounted volume.
// Re-check after the confirmation dialog, which can remain open indefinitely.
async function inspect(folder, mutate, protectedPaths) {
  if (mutate) assertMutable(folder,protectedPaths)
  const info = await stat(folder)
  if (!info.isDirectory()) fail('invalid')
  if (mutate) {
    const [real,parent] = await Promise.all([fs.realpath(folder),stat(path.dirname(folder))])
    if (path.relative(real,folder) || !parent.isDirectory() || info.dev !== parent.dev) fail('protected')
  }
  return info
}

function createFolderActions({ player, dialog, shell, clipboard, protectedPaths = [] }) {
  const home = os.homedir()
  const protectedRoots = [home, process.execPath, process.resourcesPath, process.env.OXLYC_SETTINGS_DIR,
    ...['Music','Desktop','Documents','Downloads','Pictures','Videos','Movies','Library','AppData'].map(dir => path.join(home,dir)),
    ...protectedPaths].filter(localPath)
  let busy = false
  return async function folderAction(action, raw, { language, name } = {}) {
    const en = language === 'en'
    const error = code => ({ ok:false, error:messages[Object.hasOwn(messages,code) ? code : 'failed'][en ? 1 : 0] })
    if (busy) return error('busy')
    busy = true
    try {
      if (action === 'paste-path') {
        try {
          const text = clipboard.readText().trim()
          // File-list clipboard formats may not carry a text path. Let the
          // existing audio paste handler validate those and confirm moves.
          if (!text) return { ...error('paste'), noText:true }
          const folder = checkedPath(text.replace(/^"([^"]+)"$/, '$1'))
          if (!(await stat(folder)).isDirectory()) return error('paste')
          return { ok:true, path:folder }
        } catch { return error('paste') }
      }
      const folder = checkedPath(raw)
      const mutate = ['rename-folder','trash-folder','cut-folder'].includes(action)
      const info = await inspect(folder,mutate,protectedRoots)
      if (action === 'folder-properties') {
        const label = path.basename(folder) || folder
        const detail = folder + '\n' + (en ? 'Modified  ' : '修改时间  ') + info.mtime.toLocaleString(en ? 'en-US' : 'zh-CN')
        const { response } = await dialog.showMessageBox(player, {
          type:'info', title:en ? 'Folder properties' : '文件夹属性', message:label, detail,
          buttons:en ? ['Close','Copy details'] : ['关闭','复制信息'], defaultId:0, cancelId:0,
        })
        if (response === 1) clipboard.writeText(detail)
        return { ok:true }
      }
      if (action === 'copy-folder-item' || action === 'cut-folder') {
        if (folder === path.parse(folder).root) return error('protected')
        if (!await fileClipboard.writeFolderClipboard(clipboard,folder,action === 'cut-folder')) return error('clipboard')
        return { ok:true }
      }
      if (action === 'rename-folder') {
        if (!validName(name) || name.trim() !== name || name.length > 255) return error('name')
        const destination = path.join(path.dirname(folder),name)
        if (destination === folder) return { ok:true, path:folder }
        assertMutable(destination,protectedRoots)
        try { await stat(destination); return error('EEXIST') }
        catch (e) { if (e.code !== 'ENOENT') throw e }
        await unchanged()
        await fs.rename(folder,destination)
        return { ok:true, path:destination }
      }
      if (action === 'trash-folder') {
        const { response } = await dialog.showMessageBox(player,{
          type:'warning', title:en ? 'Move folder to Trash' : '文件夹移到回收站',
          message:en ? 'Move the entire folder and all its contents to Trash?' : '将整个文件夹及其中的全部内容移到回收站？',
          detail:folder + '\n\n' + (en ? 'Includes subfolders and all files, even those not shown in the player.'
            : '包括所有子文件夹和文件，也包括播放器中没有显示的内容。'),
          buttons:en ? ['Cancel','Move to Trash'] : ['取消','移到回收站'], defaultId:0, cancelId:0,
        })
        if (response !== 1 || player?.isDestroyed?.()) return { ok:false, cancelled:true }
        await unchanged()
        try { await shell.trashItem(folder) } catch { return error('trash') }
        return { ok:true }
      }
      return error('invalid')

      async function unchanged() {
        const now = await inspect(folder,true,protectedRoots)
        if (info.ino !== now.ino || info.dev !== now.dev || info.birthtimeNs !== now.birthtimeNs ||
            info.ctimeNs !== now.ctimeNs || player?.isDestroyed?.()) fail('changed')
      }
    } catch (e) { return error(e?.code === 'ENOENT' ? 'changed' : e?.code) }
    finally { busy = false }
  }
}

module.exports = { createFolderActions }
