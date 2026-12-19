const { contextBridge, ipcRenderer, webUtils } = require('electron')
const request = (action, value, language) => ipcRenderer.invoke('local:library', action, value, language)
contextBridge.exposeInMainWorld('localPlayer', {
  createShortcut: process.platform === 'win32' ? language => request('shortcut', language) : null,
  roots: () => request('roots'),
  driveLabels: () => request('drive-labels'),
  branches: (dir,hidden) => request('branches',dir,hidden),
  online: dir => request('online',dir),
  cancelScan: () => request('cancel-scan'),
  folderAction: (action,options) => request('folder-action',action,options),
  list: (directory, mode) => request('list', directory, mode),
  menu: info => request('context-menu', info),
  files: (action, options) => request('files', action, options),
  windows: process.platform === 'win32',
  choose: (kind, language) => request('choose', kind, language),
  media: (file, force) => request('media', file, force === true),
  metadata: file => request('metadata', file),
  analyze: file => request('analyze', file),
  reveal: file => request('reveal', file),
  drop: file => request('drop', webUtils.getPathForFile(file)),
  dragFile: (file, folder) => request(folder ? 'drag-folder' : 'drag-file', file),
  onSignalVisibility(callback) {
    const listener = (_event, visible) => callback(visible)
    ipcRenderer.on('local:signal-visible', listener)
    return () => ipcRenderer.removeListener('local:signal-visible', listener)
  },
  onCommand(callback) {
    const listener = (_event, command) => callback(command)
    ipcRenderer.on('local:command', listener)
    ipcRenderer.send('local:ready')
    return () => ipcRenderer.removeListener('local:command', listener)
  },
})
