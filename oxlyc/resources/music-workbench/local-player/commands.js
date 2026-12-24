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

function createPlayerCommand({ lookupTrack, send }) {
  let busy = false
  return async function command(owner, input) {
    const action = input?.action
    if (!['open', 'track', 'pause'].includes(action)) return { ok: false, code: 'failed' }
    if (!send) return { ok: false, code: 'unsupported' }
    if (busy) return { ok: false, code: 'busy' }
    busy = true
    try {
      // The standalone player owns its language and current playback state.
      const request = { action: action === 'track' ? 'file' : action }
      if (action === 'track') {
        // Resolve stored references only. A linked favorite never initiates a download.
        try { request.path = (await lookupTrack(input.reference))?.filePath } catch { /* Removed while choosing. */ }
        if (!localPath(request.path) || !isAudio(request.path)) return { ok: false, code: 'unavailable' }
        const info = await stat(request.path).catch(() => null)
        if (!info?.isFile()) return { ok: false, code: 'unavailable' }
      }
      if (owner.isDestroyed()) return { ok: false, code: 'failed' }
      return await send(request)
    } catch { return { ok: false, code: 'failed' } }
    finally { busy = false }
  }
}

module.exports = { createPlayerCommand, chooseAudio }
