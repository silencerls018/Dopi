const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('musicApp', {
  supportsPlayerShortcut: process.platform === 'win32',
  localPlayerCommand: (action, language, reference) => ipcRenderer.invoke('music:local-player', { action, language, reference }),
  onAudioAccess: callback => {
    const listener = (_event, value) => callback(value)
    ipcRenderer.on('music:audio-access', listener)
    return () => ipcRenderer.removeListener('music:audio-access', listener)
  },
  listeningHistory: () => ipcRenderer.invoke('music:listening-list'),
  markListened: (input) => ipcRenderer.invoke('music:listening-mark', input),
  favorites: () => ipcRenderer.invoke('music:favorites-list'),
  favoriteLinksTarget: () => ipcRenderer.invoke('music:favorite-links-target'),
  saveFavoriteLinksTarget: input => ipcRenderer.invoke('music:favorite-links-target-save', input),
  favoriteLinksSetup: action => ipcRenderer.invoke('music:favorite-links-setup', action),
  favoriteLinksQr: action => ipcRenderer.invoke('music:favorite-links-qr', action),
  openFavoriteLinksAuth: url => ipcRenderer.invoke('music:favorite-links-open-auth', url),
  syncFavoriteLinks: remote => ipcRenderer.invoke('music:favorite-links-sync', remote),
  creativeFavorites: () => ipcRenderer.invoke('music:creative-favorites-list'),
  addCreativeFavorite: input => ipcRenderer.invoke('music:creative-favorites-add', input),
  removeCreativeFavorite: input => ipcRenderer.invoke('music:creative-favorites-remove', input),
  useCreativeFavorite: input => ipcRenderer.invoke('music:creative-favorites-use', input),
  addFavorite: (input) => ipcRenderer.invoke('music:favorites-add', input),
  moveFavorite: (input) => ipcRenderer.invoke('music:favorites-move', input),
  removeFavorite: (input) => ipcRenderer.invoke('music:favorites-remove', input),
  createFavoriteCollection: (input) => ipcRenderer.invoke('music:favorites-create', input),
  deleteFavoriteCollection: (input) => ipcRenderer.invoke('music:favorites-delete-collection', input),
  playFavorite: (input) => ipcRenderer.invoke('music:favorites-play', input),
  saveTrackAs: (input) => ipcRenderer.invoke('music:track-save-as', input),
  localTrackFile: (input) => ipcRenderer.invoke('music:track-local-file', input),
  revealTrackFile: (input) => ipcRenderer.invoke('music:track-reveal', input),
  onFavoritesChanged: (callback) => {
    const listener = () => callback()
    ipcRenderer.on('music:favorites-changed', listener)
    return () => ipcRenderer.removeListener('music:favorites-changed', listener)
  },
  searchHistory: () => ipcRenderer.invoke('music:history-list'),
  restoreSearch: (id) => ipcRenderer.invoke('music:history-restore', id),
  deleteSearch: (id) => ipcRenderer.invoke('music:history-delete', id),
  saveSearchFilter: (input) => ipcRenderer.invoke('music:history-filter', input),
  onHistoryStatus: (callback) => {
    const listener = (_event, value) => callback(value)
    ipcRenderer.on('music:history-status', listener)
    return () => ipcRenderer.removeListener('music:history-status', listener)
  },
  getStorage: () => ipcRenderer.invoke('music:storage-get'),
  chooseStorage: () => ipcRenderer.invoke('music:storage-choose'),
  resetStorage: () => ipcRenderer.invoke('music:storage-reset'),
  openStorage: () => ipcRenderer.invoke('music:storage-open'),
  sharedSettings: () => ipcRenderer.invoke('music:shared-settings'),
  analysisSettings: refreshSource => ipcRenderer.invoke('music:analysis-settings', refreshSource),
  saveAnalysisSettings: input => ipcRenderer.invoke('music:analysis-save', input),
  refreshMusicModels: () => ipcRenderer.invoke('music:models-refresh'),
  canvasMenu: (item) => ipcRenderer.invoke('music:canvas-menu', item),
  onCanvasStatus: (callback) => {
    const listener = (_event, value) => callback(value)
    ipcRenderer.on('music:canvas-status', listener)
    return () => ipcRenderer.removeListener('music:canvas-status', listener)
  },
  analyzeScript: (input) => ipcRenderer.invoke('script:analyze', input),
  cancelAnalysis: () => ipcRenderer.invoke('script:cancel'),
  musicPlans: () => ipcRenderer.invoke('music:plans-list'),
  restoreMusicPlan: id => ipcRenderer.invoke('music:plan-restore', id),
  saveMusicPlan: id => ipcRenderer.invoke('music:plan-save', id),
  deleteMusicPlan: id => ipcRenderer.invoke('music:plan-delete', id),
  saveMusicPrompt: input => ipcRenderer.invoke('music:plan-prompt', input),
  onAnalysisProgress: (callback) => {
    const listener = (_event, value) => callback(value)
    ipcRenderer.on('music:analysis-progress', listener)
    return () => ipcRenderer.removeListener('music:analysis-progress', listener)
  },
  listSkills: () => ipcRenderer.invoke('skills:list'),
  workflowTrace: () => ipcRenderer.invoke('music:workflow-trace'),
  approveDirection: (input) => ipcRenderer.invoke('music:approve-direction', input),
  refineSearch: (input) => ipcRenderer.invoke('music:refine-search', input),
  chooseLibrary: () => ipcRenderer.invoke('music:choose-library'),
  openSearch: (input) => ipcRenderer.invoke('music:open-search', input),
  autoSearch: (input) => ipcRenderer.invoke('music:auto-search', input),
  cancelSearch: () => ipcRenderer.invoke('music:cancel-search'),
  selectCandidate: (input) => ipcRenderer.invoke('music:select-candidate', input),
  localCandidate: (input) => ipcRenderer.invoke('music:local-candidate', input),
  onSourceProgress: (callback) => {
    const listener = (_event, value) => callback(value)
    ipcRenderer.on('music:source-progress', listener)
    return () => ipcRenderer.removeListener('music:source-progress', listener)
  },
  nextCandidate: (sessionId) => ipcRenderer.invoke('music:next-candidate', sessionId),
  prefetchNext: (input) => ipcRenderer.invoke('music:prefetch-next', input),
  previousCandidate: (sessionId) => ipcRenderer.invoke('music:previous-candidate', sessionId),
  adoptCandidate: (sessionId) => ipcRenderer.invoke('music:adopt-candidate', sessionId),
  adoptFile: (input) => ipcRenderer.invoke('music:adopt-file', input),
  canvasContext: () => ipcRenderer.invoke('music:canvas-context'),
  openSource: (url) => ipcRenderer.invoke('music:open-source', url),
  generate: (input) => ipcRenderer.invoke('music:generate', input),
  saveAs: (input) => ipcRenderer.invoke('music:save-as', input),
  showFile: (filePath) => ipcRenderer.invoke('music:show-file', filePath),
})
