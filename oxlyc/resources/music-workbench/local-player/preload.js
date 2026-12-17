const { contextBridge, ipcRenderer, webUtils } = require('electron')
const request = (action, value, language) => ipcRenderer.invoke('local:library', action, value, language)
contextBridge.exposeInMainWorld('localPlayer', {
  createShortcut: process.platform === 'win32' ? language => request('shortcut', language) : null,
  roots: () => request('roots'),
  list: directory => request('list', directory),
  choose: (kind, language) => request('choose', kind, language),
  media: (file, force) => request('media', file, force === true),
  metadata: file => request('metadata', file),
  analyze: file => request('analyze', file),
  reveal: file => request('reveal', file),
  drop: file => request('drop', webUtils.getPathForFile(file)),
  onCommand(callback) {
    const listener = (_event, command) => callback(command)
    ipcRenderer.on('local:command', listener)
    ipcRenderer.send('local:ready')
    return () => ipcRenderer.removeListener('local:command', listener)
  },
})
