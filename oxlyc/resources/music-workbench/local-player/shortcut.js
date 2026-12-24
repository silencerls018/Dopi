const fs = require('node:fs')
const path = require('node:path')

// Explorer and the taskbar require a real ICO path outside the application archive.
function playerIcon(app) {
  const source = path.join(__dirname, process.platform === 'win32' ? 'player-icon.ico' : 'player-icon.png')
  if (process.platform !== 'win32') return source
  const root = process.env.OXLYC_SETTINGS_DIR?.trim()
  const profile = root ? path.join(root, 'local-player') : app.getPath('userData')
  const icon = path.join(profile, 'player-record.ico')
  try {
    const bytes = fs.readFileSync(source)
    if (!fs.existsSync(icon) || !fs.readFileSync(icon).equals(bytes)) {
      fs.mkdirSync(profile, { recursive: true })
      const staging = icon + '.tmp-' + process.pid
      fs.writeFileSync(staging, bytes)
      fs.renameSync(staging, icon)
    }
    return icon
  } catch { return source }
}

function playerArgs(app) {
  const launch = app.isPackaged ? [] : ['"' + app.getAppPath() + '"']
  // The development launcher and portable installations may have a custom
  // profile. A shortcut must find the same player and saved directories.
  const root = process.env.OXLYC_SETTINGS_DIR?.trim()
  if (root && path.isAbsolute(root) && !root.includes('"')) launch.push('--user-data-dir="' + path.resolve(root) + '"')
  return [...launch, '--local-player'].join(' ')
}

// Only invoked by an explicit click. Preserve unrelated links and custom icons.
function createShortcut(app, shell, language, standalone) {
  if (process.platform !== 'win32') return { ok: false, code: 'unsupported' }
  try {
    const name = standalone ? 'Dopi Player' : language === 'en' ? 'Local Player' : '本地播放器'
    const link = path.join(app.getPath('desktop'), name + '.lnk')
    const args = standalone ? '' : playerArgs(app)
    const target = standalone?.executable || process.execPath
    if (fs.existsSync(link)) {
      const current = shell.readShortcutLink(link)
      if (current.target.toLowerCase() !== target.toLowerCase() || current.args !== args) return { ok: false, code: 'conflict' }
      // Older shortcuts were created from the workbench profile.
      const oldIcon = path.join(app.getPath('userData'), '..', 'music-workbench', 'local-player.ico')
      if (current.icon?.toLowerCase() !== oldIcon.toLowerCase()) return { ok: true }
      const updated = shell.writeShortcutLink(link, 'update', { icon: playerIcon(app), iconIndex: 0 })
      return updated ? { ok: true } : { ok: false, code: 'failed' }
    }
    const created = shell.writeShortcutLink(link, 'create', {
      target, args, icon: playerIcon(app), iconIndex: 0, description: name,
      appUserModelId: standalone?.appId || 'com.oxlyc.local-player',
    })
    return created ? { ok: true } : { ok: false, code: 'failed' }
  } catch { return { ok: false, code: 'failed' } }
}

module.exports = { createShortcut, playerIcon, playerArgs }
