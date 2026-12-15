/* global byId, callMusic, refreshFavorites, requestFavoriteSyncAccess */
const favoriteSyncPanel = byId('favoriteLinkSync')
const favoriteSyncInput = byId('favoriteLinksRemote')
const favoriteSyncStatus = byId('favoriteLinkSyncStatus')
const favoriteSyncButton = byId('syncFavoriteLinks')
const favoriteSyncLogin = byId('favoriteLinksLogin')
let favoriteSyncClicks = [], favoriteSyncRemote = '', favoriteSyncBusy = false, favoriteSyncRevision = 0
let favoriteSyncLoading = false
let favoriteSyncSave = null

function updateFavoriteSyncHint() {
  const value = favoriteSyncInput.value.trim()
  const hint = byId('favoriteLinksHint')
  hint.textContent = /^https:\/\/cnb\.cool\//i.test(value)
    ? '首次同步此仓库时，用手机扫码确认授权即可。'
    : '请粘贴仓库的 HTTPS 克隆地址。CNB 仓库支持扫码授权。'
  favoriteSyncLogin.classList.add('hidden')
}

function updateFavoriteSyncControls() {
  favoriteSyncInput.disabled = !favoriteSyncRemote || favoriteSyncBusy || Boolean(favoriteSyncSave)
  favoriteSyncButton.disabled = favoriteSyncLoading || favoriteSyncBusy || Boolean(favoriteSyncRemote && !favoriteSyncInput.value.trim())
  const readyLabel = favoriteSyncRemote || favoriteSyncLoading ? '同步音乐收藏' : '重新读取仓库'
  favoriteSyncButton.textContent = favoriteSyncBusy ? '同步中…' : readyLabel
}

async function loadFavoriteSyncTarget() {
  const revision = ++favoriteSyncRevision
  favoriteSyncLoading = true
  favoriteSyncRemote = ''
  favoriteSyncInput.value = ''
  favoriteSyncStatus.textContent = ''
  favoriteSyncLogin.classList.add('hidden')
  byId('favoriteLinksHint').textContent = ''
  updateFavoriteSyncControls()
  byId('favoriteLinksTarget').textContent = '正在读取同步仓库…'
  await favoriteSyncSave?.catch(() => {})
  if (revision !== favoriteSyncRevision) return
  const target = await callMusic('favoriteLinksTarget')
  if (revision !== favoriteSyncRevision) return
  favoriteSyncLoading = false
  if (target.ok && target.remote) {
    favoriteSyncRemote = target.remote
    favoriteSyncInput.value = target.remote
    updateFavoriteSyncHint()
    byId('favoriteLinksTarget').textContent = `分支：${target.branch}`
  } else {
    byId('favoriteLinksTarget').textContent = target.error || '读取同步仓库失败。'
  }
  updateFavoriteSyncControls()
}
favoriteSyncInput.addEventListener('input', () => {
  favoriteSyncStatus.textContent = ''
  updateFavoriteSyncHint()
  updateFavoriteSyncControls()
})
byId('favoriteCollections').addEventListener('click', event => {
  if (!favoriteSyncPanel.classList.contains('hidden')) return
  if (event.target.closest('button')?.dataset.collection !== 'all') { favoriteSyncClicks = []; return }
  const now = Date.now()
  favoriteSyncClicks = [...favoriteSyncClicks.filter(time => now - time <= 2000), now]
  if (favoriteSyncClicks.length < 6) return
  favoriteSyncClicks = []
  favoriteSyncPanel.classList.remove('hidden')
  void loadFavoriteSyncTarget()
}, true)

// Leaving the music favorites view locks the controls, as in the prompt library.
const favoriteSyncViews = ['audioFavoritesPanel', 'favoritesPage', 'acquisitionSection'].map(byId)
const favoriteSyncVisibility = new MutationObserver(() => {
  if (favoriteSyncViews.some(view => view.classList.contains('hidden'))) {
    favoriteSyncClicks = []
    favoriteSyncRemote = ''
    favoriteSyncLoading = false
    favoriteSyncRevision++
    byId('favoriteAccess').close()
    favoriteSyncPanel.classList.add('hidden')
    favoriteSyncStatus.textContent = ''
  }
})
for (const view of favoriteSyncViews) favoriteSyncVisibility.observe(view, { attributes: true, attributeFilter: ['class'] })

function saveFavoriteSyncTarget(revision) {
  if (favoriteSyncSave) return favoriteSyncSave
  const remote = favoriteSyncInput.value
  if (remote === favoriteSyncRemote) return Promise.resolve(remote)
  favoriteSyncSave = callMusic('saveFavoriteLinksTarget', { remote, expectedRemote: favoriteSyncRemote })
    .then(target => {
      if (!target.ok) throw new Error(target.error || '仓库地址保存失败。')
      if (revision === favoriteSyncRevision) {
        favoriteSyncRemote = target.remote
        favoriteSyncInput.value = target.remote
      }
      return target.remote
    }).finally(() => {
      favoriteSyncSave = null
      updateFavoriteSyncControls()
    })
  updateFavoriteSyncControls()
  return favoriteSyncSave
}

async function showFavoriteSyncError(error, revision) {
  if (revision !== favoriteSyncRevision) return
  favoriteSyncStatus.textContent = error.message
  const expectedRemote = favoriteSyncRemote
  const target = await callMusic('favoriteLinksTarget')
  if (revision === favoriteSyncRevision && favoriteSyncRemote === expectedRemote && target.ok && target.remote !== expectedRemote) {
    favoriteSyncRemote = ''
    favoriteSyncLogin.classList.add('hidden')
    updateFavoriteSyncControls()
  }
}

favoriteSyncInput.addEventListener('blur', () => {
  if (favoriteSyncInput.disabled || !favoriteSyncInput.validity.valid || favoriteSyncInput.value === favoriteSyncRemote) return
  const revision = favoriteSyncRevision
  void saveFavoriteSyncTarget(revision).then(() => {
    if (revision === favoriteSyncRevision && !favoriteSyncBusy) favoriteSyncStatus.textContent = '仓库地址已保存。'
  }).catch(error => {
    if (!favoriteSyncBusy) void showFavoriteSyncError(error, revision)
  })
})

async function syncFavoriteLinks(reauthorize = false) {
  if (favoriteSyncBusy || favoriteSyncLoading) return
  if (!favoriteSyncRemote) {
    await loadFavoriteSyncTarget()
    return
  }
  const revision = favoriteSyncRevision
  favoriteSyncBusy = true
  favoriteSyncLogin.classList.add('hidden')
  updateFavoriteSyncControls()
  favoriteSyncStatus.textContent = '正在检查仓库授权…'
  try {
    const remote = await saveFavoriteSyncTarget(revision)
    if (revision !== favoriteSyncRevision) return
    const setup = await callMusic('favoriteLinksSetup', { kind: 'status', remote })
    if (revision !== favoriteSyncRevision) return
    if (!setup.ok) throw new Error(setup.error || '读取仓库授权失败，请重试。')
    const ready = await requestFavoriteSyncAccess(remote, setup.status, reauthorize)
    if (revision !== favoriteSyncRevision) return
    if (!ready) {
      favoriteSyncStatus.textContent = '已取消同步。'
      return
    }
    favoriteSyncStatus.textContent = '正在同步音乐收藏…'
    const result = await callMusic('syncFavoriteLinks', remote)
    if (!result.ok) {
      if (revision === favoriteSyncRevision && result.needsLogin) {
        favoriteSyncLogin.textContent = '重新授权并同步'
        favoriteSyncLogin.classList.remove('hidden')
      }
      throw new Error(result.error || '同步失败，请重试。')
    }
    await refreshFavorites()
    if (revision !== favoriteSyncRevision) return
    if (result.readOnly) {
      favoriteSyncStatus.textContent = `当前账号仅有读取权限。已下载收藏，本地新增 ${result.added} 首。上传需要仓库写入权限。`
      favoriteSyncLogin.textContent = '换账号授权并同步'
      favoriteSyncLogin.classList.remove('hidden')
    } else {
      favoriteSyncStatus.textContent = `已同步 ${result.count} 首的地址，本地新增 ${result.added} 首。${result.skipped ? `跳过 ${result.skipped} 首没有可同步地址的音乐。` : ''}`
    }
  } catch (error) {
    await showFavoriteSyncError(error, revision)
  } finally {
    favoriteSyncBusy = false
    updateFavoriteSyncControls()
  }
}
favoriteSyncLogin.addEventListener('click', () => { void syncFavoriteLinks(true) })
byId('favoriteLinksSettings').addEventListener('submit', event => {
  event.preventDefault()
  void syncFavoriteLinks()
})
