const { app, BrowserWindow, Menu, dialog, ipcMain, shell, screen } = require('electron')
const path = require('node:path')
const fs = require('node:fs')
const { pathToFileURL } = require('node:url')
const { createLibrary, isAudio, localPath } = require('./library')
const { chooseAudio } = require('./commands')
const { playerIcon, playerArgs, createShortcut } = require('./shortcut')

function start({ serveMusicPipe }) {
  const root = process.env.OXLYC_SETTINGS_DIR?.trim() || app.getPath('userData')
  process.env.OXLYC_SETTINGS_DIR = root
  const profile = path.join(root, 'local-player')
  fs.mkdirSync(profile, { recursive: true })
  app.setPath('userData', profile)
  app.setPath('sessionData', profile)
  app.setName('本地播放')
  if (process.platform === 'win32') app.setAppUserModelId('com.oxlyc.local-player')
  if (!app.requestSingleInstanceLock()) { app.quit(); return }

  let player, server, library
  let ready = false
  const queue = []
  function focus() {
    if (!player || player.isDestroyed()) return
    if (player.isMinimized()) player.restore()
    player.show()
    player.focus()
  }
  app.on('second-instance', focus)
  app.on('window-all-closed', () => app.quit())
  let disposing = false
  app.on('will-quit', event => {
    if (!library || disposing) return
    event.preventDefault()
    disposing = true
    server?.close()
    // All windows have closed. Finish cleanup before exiting, without
    // re-entering a pending quit event from a Promise microtask.
    const deadline = setTimeout(() => app.exit(0), 5000)
    Promise.resolve().then(() => library.dispose()).catch(error => {
      console.warn('[local-player:cleanup]', error.message)
    }).finally(() => setImmediate(() => {
      clearTimeout(deadline)
      app.exit(0)
    }))
  })

  app.whenReady().then(async () => {
    Menu.setApplicationMenu(null)
    const area = screen.getPrimaryDisplay().workAreaSize
    library = createLibrary({ music: app.getPath('music'), home: app.getPath('home'),
      desktop: app.getPath('desktop'), temp: app.getPath('temp') })
    const icon = playerIcon(app)
    player = new BrowserWindow({
      width: Math.min(1180, area.width), height: Math.min(790, area.height),
      minWidth: Math.min(700, area.width), minHeight: Math.min(500, area.height),
      title: '本地播放', backgroundColor: '#f7f8fb', show: false, icon,
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'), sandbox: true, contextIsolation: true,
        nodeIntegration: false, backgroundThrottling: false,
      },
    })
    if (process.platform === 'win32') player.setAppDetails({
      appId: 'com.oxlyc.local-player', appIconPath: icon, appIconIndex: 0,
      relaunchCommand: '"' + process.execPath + '" ' + playerArgs(app),
      relaunchDisplayName: '本地播放',
    })
    const page = path.join(__dirname, 'ui', 'index.html')
    const contents = player.webContents
    contents.setWindowOpenHandler(() => ({ action: 'deny' }))
    contents.on('will-navigate', event => event.preventDefault())
    contents.on('did-start-navigation', (_event, _url, inPlace, mainFrame) => {
      if (mainFrame && !inPlace) ready = false
    })
    const trusted = event => event.sender === contents && event.senderFrame === contents.mainFrame &&
      event.senderFrame.url === pathToFileURL(page).href
    ipcMain.on('local:ready', event => {
      if (!trusted(event)) return
      ready = true
      for (const command of queue.splice(0)) contents.send('local:command', command)
    })
    ipcMain.handle('local:library', async (event, action, value, option) => {
      if (!trusted(event)) throw new Error('INVALID_SENDER')
      if (action === 'shortcut') return createShortcut(app, shell, value)
      if (action === 'roots') return library.roots()
      if (action === 'choose' && ['file', 'folder'].includes(value)) return chooseAudio(dialog, player, value, option)
      if (!localPath(value)) throw new Error('INVALID_PATH')
      if (action === 'list') return library.list(value)
      if (action === 'drop') {
        const info = await fs.promises.stat(value)
        if (info.isDirectory()) return { kind: 'folder', path: value }
        if (info.isFile() && isAudio(value)) return { kind: 'file', path: value }
        return null
      }
      if (!isAudio(value)) throw new Error('INVALID_AUDIO')
      if (action === 'media') return library.media(value, option === true)
      if (action === 'metadata') return library.metadata(value)
      if (action === 'analyze') return library.analyze(value)
      if (action === 'reveal') { shell.showItemInFolder(value); return true }
      throw new Error('INVALID_ACTION')
    })
    server = await serveMusicPipe('player', async message => {
      const command = message?.command
      if (message?.action !== 'player' || !['open', 'file', 'folder', 'toggle', 'stop', 'pause'].includes(command?.action)) {
        throw new Error('INVALID_COMMAND')
      }
      if (['folder', 'file'].includes(command.action) && (!localPath(command.path) ||
        (command.action === 'file' && !isAudio(command.path)))) throw new Error('INVALID_PATH')
      if (ready) contents.send('local:command', command)
      else queue.push(command)
      if (['open', 'file', 'folder'].includes(command.action) && ready) focus()
      return { ok: true }
    })
    player.once('ready-to-show', focus)
    await player.loadFile(page)
  }).catch(error => {
    console.error('[local-player]', error.message)
    app.exit(1)
  })
}

module.exports = { start }
