/* global byId, callMusic */
/* exported requestFavoriteSyncAccess */

// The user has already clicked Sync. Resume that one request only after
// authorization completes, or when they explicitly select their local Git login.
function requestFavoriteSyncAccess(remote, status, reauthorize) {
  const cnb = new URL(remote).origin === 'https://cnb.cool'
  const loginRequired = reauthorize || (cnb && !status.username)
  if (status.gitInstalled && !loginRequired) return Promise.resolve(true)

  const dialog = byId('favoriteAccess')
  const error = byId('favoriteAccessError')
  const image = byId('favoriteQrImage')
  const hint = byId('favoriteScanHint')
  const openAuth = byId('favoriteOpenAuth')
  const retry = byId('favoriteRefreshQr')
  const switchLogin = byId('favoriteAccessSwitch')
  const moreOptions = byId('favoriteAccessOptions')
  const useGit = byId('favoriteUseGit')
  const install = byId('favoriteInstallGit')
  const username = byId('favoriteUsername')
  const token = byId('favoriteToken')
  const submit = byId('favoriteTokenSubmit')
  const listeners = new AbortController()
  const options = { signal: listeners.signal }
  let scanId, pollTimer, verificationUrl

  function ignoreResult(result) {
    if (!dialog.open || listeners.signal.aborted) return true
    if (!result.ok && result.error?.includes('同步仓库已更改')) {
      dialog.close('changed')
      return true
    }
    return false
  }

  function stopScan() {
    clearTimeout(pollTimer)
    image.removeAttribute('src')
    image.classList.add('hidden')
    openAuth.classList.add('hidden')
    verificationUrl = ''
    if (scanId) {
      void callMusic('favoriteLinksQr', { kind: 'cancel', remote, id: scanId })
      scanId = null
    }
  }

  async function scan(kind, id) {
    const result = await callMusic('favoriteLinksQr', { kind, remote, id })
    if (id !== scanId || ignoreResult(result)) return
    if (!result.ok || (kind === 'start' && !result.image)) {
      stopScan()
      hint.textContent = ''
      error.textContent = result.error?.replaceAll('「登录仓库」', '「其他登录方式」') || '无法生成二维码，请重试。'
      retry.classList.remove('hidden')
      return
    }
    if (result.state === 'complete') {
      scanId = null
      dialog.close('authorized')
      return
    }
    if (kind === 'start') {
      image.src = result.image
      image.classList.remove('hidden')
      verificationUrl = result.url
      openAuth.classList.remove('hidden')
      hint.textContent = '用手机扫码，在 CNB 确认授权后会自动同步。'
    }
    pollTimer = setTimeout(() => { void scan('poll', id) }, Math.max(250, result.retryInMs ?? 1500))
  }

  function showLogin(useQr) {
    stopScan()
    error.textContent = ''
    token.value = ''
    moreOptions.open = false
    byId('favoriteInstall').classList.add('hidden')
    byId('favoriteAccessTitle').textContent = useQr ? '扫码授权并同步' : '登录仓库并同步'
    byId('favoriteScan').classList.toggle('hidden', !useQr)
    byId('favoriteTokenForm').classList.toggle('hidden', useQr)
    useGit.classList.toggle('hidden', Boolean(status.username || status.qrExpired))
    switchLogin.classList.toggle('hidden', !cnb)
    switchLogin.textContent = useQr ? '改用访问令牌' : '改用扫码登录'
    if (useQr) {
      hint.textContent = '正在获取 CNB 授权二维码…'
      retry.classList.add('hidden')
      scanId = crypto.randomUUID()
      void scan('start', scanId)
    } else {
      username.value = cnb ? 'cnb' : ''
      username.readOnly = cnb
      if (cnb) token.focus()
      else username.focus()
    }
  }

  install.addEventListener('click', async () => {
    install.disabled = true
    install.textContent = '正在安装…'
    const result = await callMusic('favoriteLinksSetup', { kind: 'install', remote })
    if (ignoreResult(result)) return
    install.disabled = false
    if (!result.ok || !result.status.gitInstalled) {
      error.textContent = result.error || '请在下载页安装 Git，完成后点击「检查安装并继续」。'
      install.textContent = '检查安装并继续'
      return
    }
    if (loginRequired) showLogin(cnb)
    else dialog.close('authorized')
  }, options)
  retry.addEventListener('click', () => showLogin(true), options)
  switchLogin.addEventListener('click', () => showLogin(byId('favoriteScan').classList.contains('hidden')), options)
  openAuth.addEventListener('click', async () => {
    const url = verificationUrl
    const result = await callMusic('openFavoriteLinksAuth', url)
    if (!result.ok && url === verificationUrl) error.textContent = '请用手机扫描二维码，或重新获取授权链接。'
  }, options)
  byId('favoriteTokenForm').addEventListener('submit', async event => {
    event.preventDefault()
    if (submit.disabled) return
    submit.disabled = switchLogin.disabled = useGit.disabled = true
    error.textContent = '正在验证仓库权限…'
    const result = await callMusic('favoriteLinksSetup', { kind: 'login', remote, username: username.value, token: token.value })
    if (ignoreResult(result)) return
    submit.disabled = switchLogin.disabled = useGit.disabled = false
    if (result.ok) dialog.close('authorized')
    else error.textContent = result.error
  }, options)
  useGit.addEventListener('click', () => dialog.close('git'), options)
  byId('cancelFavoriteAccess').addEventListener('click', () => dialog.close(), options)

  dialog.returnValue = ''
  error.textContent = ''
  submit.disabled = switchLogin.disabled = install.disabled = useGit.disabled = false
  byId('favoriteAccessRemote').textContent = remote
  dialog.showModal()
  if (status.gitInstalled) showLogin(cnb)
  else {
    byId('favoriteAccessTitle').textContent = '安装同步工具'
    install.textContent = '安装 Git'
    byId('favoriteInstall').classList.remove('hidden')
    for (const id of ['favoriteScan', 'favoriteTokenForm', 'favoriteUseGit', 'favoriteAccessSwitch']) byId(id).classList.add('hidden')
  }
  return new Promise((resolve, reject) => {
    dialog.addEventListener('close', () => {
      listeners.abort()
      stopScan()
      token.value = ''
      username.value = ''
      if (dialog.returnValue === 'changed') reject(new Error('同步仓库已更改，请重新读取仓库后再试。'))
      else resolve(dialog.returnValue === 'authorized' || dialog.returnValue === 'git')
    }, { once: true })
  })
}
