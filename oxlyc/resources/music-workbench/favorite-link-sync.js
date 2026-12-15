function syncFailure(error) {
  const detail = error.message || '音乐收藏同步失败，请重试。'
  if (/仅有读取权限/.test(detail)) return { ok: false, needsLogin: true, error: detail }
  if (/protected branch|pre-receive hook declined|\[remote rejected\]|branch protection/i.test(detail)) {
    return { ok: false, needsLogin: true, error: '仓库拒绝写入。请确认账号可以创建或更新 music-favorites 分支。' }
  }
  if (/repository .*not found|\b404\b/i.test(detail)) {
    return { ok: false, needsLogin: true, error: '找不到仓库。请核对 HTTPS 克隆地址，或使用能访问该仓库的账号登录。' }
  }
  if (/authentication failed|access denied|permission .*denied|could not read (username|password)|\b40[13]\b|凭据|授权已过期|凭证已过期/i.test(detail)) {
    return { ok: false, needsLogin: true, error: '仓库授权失效或权限不足。请使用有写入权限的账号重新授权。' }
  }
  return { ok: false, error: detail }
}

function registerFavoriteLinkSync({ ipcMain, shell, store, shared, emit }) {
  let syncing = false
  ipcMain.handle('music:favorite-links-target', () => {
    try { return { ok: true, ...shared.favoriteLinksTarget() } }
    catch (error) { return { ok: false, error: error.message } }
  })

  // Cancellation has to reach the OAuth session even while a poll is in flight.
  ipcMain.handle('music:favorite-links-qr', async (event, action) => {
    try { return await shared.favoriteLinksQr(event.sender, action) }
    catch (error) { return { ok: false, error: error.message || '扫码登录失败，请重试。' } }
  })
  ipcMain.handle('music:favorite-links-open-auth', async (_event, address) => {
    const url = new URL(address)
    if (url.origin !== 'https://cnb.cool' || url.username || url.password || url.hash
        || url.pathname !== '/oauth2/device/verify' || !url.searchParams.get('user_code')) {
      return { ok: false, error: '授权链接无效，请重新扫码。' }
    }
    await shell.openExternal(url.href)
    return { ok: true }
  })

  function handle(channel, operation) {
    ipcMain.handle(channel, async (_event, input) => {
      if (syncing) return { ok: false, error: '音乐收藏正在同步，请稍候。' }
      syncing = true
      try {
        return { ok: true, ...await operation(input) }
      }
      catch (error) {
        if (channel === 'music:favorite-links-sync') return syncFailure(error)
        return { ok: false, error: error.message || '仓库设置失败，请重试。' }
      }
      finally { syncing = false }
    })
  }

  function checkedRemote(expected) {
    const { remote } = shared.favoriteLinksTarget()
    if (expected !== remote) throw new Error('同步仓库已更改，请重新读取仓库后再试。')
    return remote
  }

  handle('music:favorite-links-target-save', input => shared.saveFavoriteLinksTarget(input))
  handle('music:favorite-links-setup', async action => ({ status: await shared.favoriteLinksSetup(action) }))
  handle('music:favorite-links-sync', async expected => {
    const remote = checkedRemote(expected)
    const { bundle, skipped } = store.exportLinks()
    const initial = JSON.stringify(bundle)
    function checkLocal() {
      checkedRemote(remote)
      if (initial !== JSON.stringify(store.exportLinks().bundle)) throw new Error('同步期间本地收藏已更改，请重新同步。')
    }
    const result = await shared.uploadFavoriteLinks(bundle, remote, checkLocal)
    try {
      checkLocal()
      const { added } = store.importLinks(result.bundle)
      emit()
      return { count: result.bundle.items.length, skipped, added, readOnly: result.readOnly }
    } catch (error) {
      const progress = result.readOnly ? '远端收藏已读取' : '远端收藏已同步'
      throw new Error(`${progress}，本地导入未完成，请重新同步。${error.message}`, { cause: error })
    }
  })
}

module.exports = { registerFavoriteLinkSync }
