const path = require('node:path')
const fs = require('node:fs/promises')
const { localPath, isAudio } = require('./library')
const { createFileActions, transferAudioFiles, validName } = require('./file-actions')
const { createFileClipboard } = require('./file-clipboard')
const { showShellMenu } = require('./windows-shell-menu')

async function directory(value) {
  if (!localPath(value)) throw new Error('INVALID_DIRECTORY')
  const target = path.resolve(value)
  if (!(await fs.lstat(target)).isDirectory()) throw new Error('NOT_A_FOLDER')
  return target
}

async function exportList(player, dialog, paths, en) {
  const result = await dialog.showSaveDialog(player, {
    title:en ? 'Export file list' : '导出文件列表',
    defaultPath:'Playlist.m3u8',
    filters:[{name:'M3U8',extensions:['m3u8']},{name:en ? 'Text' : '文本',extensions:['txt']}],
  })
  if (result.canceled || !result.filePath) return { cancelled:true }
  const dest = result.filePath
  if (!localPath(dest) || !/\.(txt|m3u8)$/i.test(dest) || paths.some(file => /[\r\n]/.test(file))) {
    return { error:en ? 'Choose a local .txt or .m3u8 file.' : '请选择本地 .txt 或 .m3u8 文件。' }
  }
  const prefix = /\.m3u8$/i.test(dest) ? '#EXTM3U\r\n' : ''
  try {
    await fs.writeFile(dest, prefix + paths.join('\r\n') + '\r\n', { flag:'wx' })
  } catch (e) {
    if (e.code !== 'EEXIST') throw e
    return { error:en ? 'File already exists. Choose another name.' : '文件已存在，请另存为新名称。' }
  }
  return { ok:true }
}

function createFileManager({ player, dialog, clipboard, shell }) {
  const perform = createFileActions({ player, dialog, clipboard, shell })
  const buffer = createFileClipboard(clipboard)
  let files = new Map(), playback = files, current, busy = false

  // The playing queue can advance while the user is browsing another folder.
  // Retain at most two snapshots and expose only the playing file outside the view.
  function listed(items) {
    files = new Map(items.map(item => [item.path,item]))
  }
  function playing(file) {
    if (files.has(file)) playback = files
    current = playback.get(file)
  }
  function known(file) {
    return files.get(file) || (current?.path === file ? current : null)
  }
  async function available(paths) {
    if (!Array.isArray(paths) || !paths.length || new Set(paths).size !== paths.length) return false
    const matches = async file => {
      const item = known(file)
      if (!item || !localPath(file) || !isAudio(file)) return false
      const info = await fs.lstat(file).catch(() => null)
      return info?.isFile() && info.size > 0 && info.size === item.size && info.mtimeMs === item.mtime
    }
    for (let i = 0; i < paths.length; i += 24) {
      if (!(await Promise.all(paths.slice(i,i+24).map(matches))).every(Boolean)) return false
    }
    return true
  }
  async function execute(action, { paths = [], folder, language, name }) {
    const en = language === 'en'
    const fail = (zh,eng) => ({ok:false,error:en ? eng : zh})
    if (busy) return fail('请等待上一个操作完成。','Wait for the previous operation to finish.')
    busy = true
    try {
      if (paths.length && !await available(paths)) {
        return fail('文件已变化或不可用，请刷新后重试。','Files have changed or are unavailable. Refresh and try again.')
      }
      const file = paths[0]
      if (action === 'paste') {
        const dest = await directory(folder)
        const entry = await buffer.read()
        if (!entry.paths.length) return fail('剪贴板中没有可粘贴的本地音频。','No local audio files on the clipboard.')
        const confirmMove = async () => {
          const answer = await dialog.showMessageBox(player, {
            type:'question', buttons:en ? ['Cancel','Move'] : ['取消','移动'], defaultId:0, cancelId:0,
            message:en ? 'Move '+entry.paths.length+' audio file(s) to this folder?' : '将 '+entry.paths.length+' 个音频文件移动到此文件夹？',
            detail:entry.paths.slice(0,5).join('\n') + (entry.paths.length > 5 ? '\n…' : '') + '\n\n→ ' + dest,
          })
          return answer.response === 1 && !player.isDestroyed()
        }
        const result = await transferAudioFiles(entry.paths,dest,entry.cut,language,confirmMove)
        if (result.ok && entry.cut) await buffer.clearCut(entry.paths)
        return { ...result, copied:!entry.cut, changed:result.changed?.map(item => known(item.from) ? item : {to:item.to}) }
      }
      if (action === 'new-folder') {
        const dest = await directory(folder)
        if (!validName(name)) {
          return fail('请输入有效的文件夹名称。','Enter a valid folder name.')
        }
        await fs.mkdir(path.join(dest,name))
        return { ok:true }
      }
      if (action === 'open-folder' || action === 'reveal-folder' || action === 'copy-folder') {
        const target = await directory(file ? path.dirname(file) : folder)
        if (action === 'copy-folder') clipboard.writeText(target)
        else if (action === 'reveal-folder' && path.dirname(target) !== target) shell.showItemInFolder(target)
        else if (await shell.openPath(target)) throw new Error('OPEN_FAILED')
        return { ok:true }
      }
      if (action === 'system-menu') {
        if (paths.length > 1) throw new Error('SELECT_ONE')
        if (!await showShellMenu(file || await directory(folder))) {
          return fail('无法打开系统菜单，可在文件夹中右键操作。','System menu unavailable. Open the folder to use it there.')
        }
        return { ok:true }
      }
      if (!file) throw new Error('NO_AUDIO')
      if (action === 'copy' || action === 'cut') return { ok:true, local:!await buffer.write(paths,action === 'cut') }
      if (action === 'copy-list') {
        clipboard.writeText(paths.join('\r\n'))
        return { ok:true }
      }
      if (action === 'save-list' || action === 'save-selected') return await exportList(player,dialog,paths,en)
      const result = await perform(action,paths,{language,name})
      if (action !== 'copy-to') {
        for (const {from,to} of result.changed || []) {
          const old = playback.get(from)
          files.delete(from)
          playback.delete(from)
          if (old && action === 'rename' && to) playback.set(to,{ ...old,path:to })
          if (current?.path === from) current = playback.get(to)
        }
      }
      return result
    } catch {
      return fail('操作失败，请检查文件位置、占用情况和权限。','Check file location, locks and permissions.')
    } finally { busy = false }
  }
  return { listed, playing, available, execute }
}
module.exports = { createFileManager, directory }
