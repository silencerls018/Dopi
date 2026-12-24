const { app, BrowserWindow, Menu, dialog, ipcMain, shell, screen, nativeImage, nativeTheme, clipboard } = require('electron')
const path = require('node:path')
const fs = require('node:fs')
const { pathToFileURL } = require('node:url')
const { createLibrary, isAudio, localPath } = require('./library')
const { chooseAudio } = require('./commands')
const { playerIcon, playerArgs, createShortcut } = require('./shortcut')
const { createFileManager, directory } = require('./file-manager')
const { showMenu } = require('./file-menu')
const { createFolderActions } = require('./folder-actions')

function start({ serveMusicPipe, requestMusicPipe, standalone }) {
  const root = (!standalone && process.env.OXLYC_SETTINGS_DIR?.trim()) || app.getPath('userData')
  process.env.OXLYC_SETTINGS_DIR = root
  const profile = path.join(root, 'local-player')
  fs.mkdirSync(profile, { recursive: true })
  app.setPath('userData', profile)
  app.setPath('sessionData', profile)
  const appId = standalone?.appId || 'com.oxlyc.local-player'
  const appName = standalone ? 'Dopi Player' : '本地播放'
  app.setName(appName)
  if (process.platform === 'win32') app.setAppUserModelId(appId)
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
  function deliver(command) {
    if (ready && !player.isDestroyed()) player.webContents.send('local:command', command)
    else queue.push(command)
  }
  if (standalone) {
    const open = argv => {
      const command = standalone.openTarget(argv)
      if (command) deliver(command)
    }
    if (process.platform === 'darwin') app.on('open-file', (event, file) => {
      event.preventDefault()
      open([file])
      focus()
    })
    open(process.argv.slice(1))
    app.on('second-instance', (_event, argv) => { open(argv.slice(1)); focus() })
    app.on('activate', focus)
  } else app.on('second-instance', focus)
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
      desktop: app.getPath('desktop'), temp: app.getPath('temp'), mediaTools: standalone?.mediaTools })
    const icon = playerIcon(app)
    // Only this independent process adopts the canvas theme. Chromium, native
    // menus and the window frame share the same prefers-color-scheme source.
    const background = () => nativeTheme.shouldUseDarkColors ? '#11131c' : '#f6f7fc'
    let themeRevision = 0
    function setTheme(value) {
      if (!['light','dark','system'].includes(value)) throw new Error('INVALID_THEME')
      themeRevision++
      if (nativeTheme.themeSource !== value) nativeTheme.themeSource = value
    }
    async function syncTheme() {
      if (!requestMusicPipe) return
      const revision = themeRevision
      const host = await requestMusicPipe('host', { action:'host-status' }, 500).catch(() => null)
      if (revision !== themeRevision || player.isDestroyed()) return
      setTheme(host?.active && ['light','dark'].includes(host.colorScheme) ? host.colorScheme : 'system')
    }
    player = new BrowserWindow({
      width: Math.min(1180, area.width), height: Math.min(790, area.height),
      minWidth: Math.min(700, area.width), minHeight: Math.min(500, area.height),
      title: '本地播放', backgroundColor:background(), show: false, icon,
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'), sandbox: true, contextIsolation: true,
        nodeIntegration: false, backgroundThrottling: false,
      },
    })
    nativeTheme.on('updated', () => {
      if (!player.isDestroyed()) player.setBackgroundColor(background())
    })
    if (process.platform === 'win32') player.setAppDetails({
      appId, appIconPath: icon, appIconIndex: 0,
      relaunchCommand: standalone ? '"' + standalone.executable + '"' : '"' + process.execPath + '" ' + playerArgs(app),
      relaunchDisplayName: appName,
    })
    const page = path.join(__dirname, 'ui', 'index.html')
    const contents = player.webContents
    // Keep the 16 ms A/B playback timer running in the background. With
    // backgroundThrottling disabled, document.hidden can remain false even
    // when minimized, so suspend only the player's drawing loop explicitly.
    let signalVisible = true
    function setSignalVisible(visible) {
      if (signalVisible === visible) return
      signalVisible = visible
      if (ready && !contents.isDestroyed()) contents.send('local:signal-visible',visible)
    }
    player.on('minimize', () => setSignalVisible(false))
    player.on('hide', () => setSignalVisible(false))
    player.on('restore', () => setSignalVisible(true))
    player.on('show', () => setSignalVisible(!player.isMinimized()))
    const files = createFileManager({ player, dialog, clipboard, shell })
    const protectedPaths = ['home','desktop','documents','downloads','music','pictures','videos','appData','userData','temp']
      .flatMap(key => { try { return [app.getPath(key)] } catch { return [] } })
    if (standalone) protectedPaths.push(standalone.executable)
    const folderAction = createFolderActions({ player, dialog, clipboard, shell, protectedPaths })
    const browsedFolders = new Set()
    function rememberFolder(value) {
      if (browsedFolders.size >= 50000) browsedFolders.delete(browsedFolders.values().next().value)
      browsedFolders.add(value)
    }
    let listing = 0
    const dragIcon = nativeImage.createFromPath(path.join(__dirname, 'player-icon.png')).resize({ width: 32, height: 32 })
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
      if (!signalVisible) contents.send('local:signal-visible', false)
      for (const command of queue.splice(0)) contents.send('local:command', command)
    })
    ipcMain.handle('local:library', async (event, action, value, option) => {
      if (!trusted(event)) throw new Error('INVALID_SENDER')
      if (action === 'shortcut') return createShortcut(app, shell, value, standalone)
      if (action === 'roots') return library.roots()
      if (action === 'drive-labels') return library.driveLabels()
      if (action === 'cancel-scan') return library.cancelScan()
      if (action === 'folder-action') {
        if (['trash-folder','rename-folder','cut-folder'].includes(value) && !browsedFolders.has(option.folder)) {
          throw new Error('UNLISTED_FOLDER')
        }
        return folderAction(value,option.folder,option)
      }
      if (action === 'choose' && ['file', 'folder'].includes(value)) return chooseAudio(dialog, player, value, option)
      if (action === 'context-menu') return showMenu(Menu,player,value)
      if (action === 'files') return files.execute(value,option)
      if (action === 'drag-file' || action === 'drag-folder') {
        const paths = Array.isArray(value) ? value : [value]
        if (action === 'drag-folder') {
          if (paths.length !== 1 || !await directory(value).catch(() => false)) return false
        } else if (!await files.available(paths)) return false
        if (contents.isDestroyed() || !trusted(event)) return false
        contents.startDrag({ file:paths[0], ...(paths.length > 1 && { files:paths }), icon:dragIcon })
        return true
      }
      if (!localPath(value)) throw new Error('INVALID_PATH')
      if (action === 'branches') {
        const items = await library.branches(value,option === true)
        for (const entry of items) rememberFolder(entry.path)
        return items
      }
      if (action === 'online') return fs.promises.stat(value).then(stat => stat.isDirectory(),() => false)
      if (action === 'list') {
        const ticket = ++listing
        if (option?.mode === 'rescan' || option === 'rescan') library.clearMetadata()
        const browse = option?.mode === 'browse' && !option.recursive
        const result = await library.list(value,{ browse,recursive:option?.recursive === true,showHidden:option?.showHidden === true })
        if (ticket === listing) {
          rememberFolder(result.path)
          if (browse) for (const entry of result.folders) rememberFolder(entry.path)
          files.listed(result.files)
        }
        return result
      }
      if (action === 'drop') {
        const info = await fs.promises.stat(value)
        if (info.isDirectory()) return { kind: 'folder', path: value }
        if (info.isFile() && isAudio(value)) return { kind: 'file', path: value }
        return null
      }
      if (!isAudio(value)) throw new Error('INVALID_AUDIO')
      if (action === 'media') {
        files.playing(value)
        return library.media(value, option === true)
      }
      if (action === 'metadata') return library.metadata(value)
      if (action === 'analyze') return library.analyze(value)
      if (action === 'reveal') { shell.showItemInFolder(value); return true }
      throw new Error('INVALID_ACTION')
    })
    if (!standalone) server = await serveMusicPipe('player', async message => {
      if (message?.action === 'player-theme') {
        setTheme(message.colorScheme)
        return { ok:true }
      }
      const command = message?.command
      if (message?.action !== 'player' || !['open', 'file', 'folder', 'toggle', 'stop', 'pause'].includes(command?.action)) {
        throw new Error('INVALID_COMMAND')
      }
      if (['folder', 'file'].includes(command.action) && (!localPath(command.path) ||
        (command.action === 'file' && !isAudio(command.path)))) throw new Error('INVALID_PATH')
      deliver(command)
      if (['open', 'file', 'folder'].includes(command.action) && ready) focus()
      return { ok: true }
    })
    // Listen first so a theme change during the initial read wins the race.
    await syncTheme()
    player.once('ready-to-show', focus)
    player.once('show', () => player.on('focus', syncTheme))
    await player.loadFile(page)
  }).catch(error => {
    console.error('[local-player]', error.message)
    app.exit(1)
  })
}

module.exports = { start }
