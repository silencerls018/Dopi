const { stat } = require('node:fs/promises')
const { audioExtensions, isAudio, localPath } = require('./library')

async function chooseAudio(dialog, owner, kind, language) {
  const en = language === 'en'
  const selection = await dialog.showOpenDialog(owner, kind === 'folder'
    ? { title: en ? 'Browse folder' : '浏览文件夹', properties: ['openDirectory'] }
    : { title: en ? 'Open audio file' : '打开音频文件', properties: ['openFile'],
      filters: [{ name: en ? 'Audio' : '音频', extensions: audioExtensions }] })
  return selection.canceled ? null : selection.filePaths[0] || null
}

function createPlayerCommand({ dialog, lookupTrack, send }) {
  let busy = false
  return async function command(owner, input) {
    const action = input?.action
    if (!['open', 'file', 'folder', 'track', 'toggle', 'stop', 'pause'].includes(action)) return { ok: false, code: 'failed' }
    if (!send) return { ok: false, code: 'unsupported' }
    if (busy) return { ok: false, code: 'busy' }
    busy = true
    try {
      const language = input.language === 'en' ? 'en' : 'zh'
      const request = { action: action === 'track' ? 'file' : action }
      if (['open', 'file', 'folder'].includes(request.action)) request.language = language
      if (action === 'track') {
        // Resolve stored references only. A linked favorite never initiates a download.
        try { request.path = lookupTrack(input.reference)?.filePath } catch { /* Removed while choosing. */ }
      } else if (action === 'folder' || action === 'file') {
        request.path = await chooseAudio(dialog, owner, action, language)
        if (!request.path) return { ok: true, canceled: true }
      }
      if (['file', 'folder'].includes(request.action)) {
        if (!localPath(request.path)) return { ok: false, code: 'unavailable' }
        const info = await stat(request.path).catch(() => null)
        const valid = request.action === 'folder' ? info?.isDirectory() : info?.isFile() && isAudio(request.path)
        if (!valid) return { ok: false, code: 'unavailable' }
      }
      if (owner.isDestroyed()) return { ok: false, code: 'failed' }
      return await send(request)
    } catch { return { ok: false, code: 'failed' } }
    finally { busy = false }
  }
}

module.exports = { createPlayerCommand, chooseAudio }
