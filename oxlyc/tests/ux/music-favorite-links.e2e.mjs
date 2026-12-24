import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { _electron } from 'playwright'
import { require as loadTs } from 'tsx/cjs/api'

const require = createRequire(import.meta.url)
const { createMusicFavorites } = require('../../resources/music-workbench/music-favorites')
const temp = mkdtempSync(path.join(os.tmpdir(), 'music-favorite-links-'))
const localStore = createMusicFavorites(temp)
const remoteStore = createMusicFavorites(path.join(temp, 'remote'))
const original = path.join(temp, 'original.wav')
writeFileSync(original, 'local file')
localStore.add({ id: 'original', provider: 'local', title: '仅在本机', filePath: original })
const song = { id: 'song', provider: 'mixkit', title: '可试听的地址', audioUrl: 'https://assets.mixkit.co/music/song.mp3' }
localStore.add(song)
remoteStore.add(song)
remoteStore.add({ id: 'page', provider: 'mixkit', title: '仅有来源页', sourceUrl: 'https://mixkit.co/free-stock-music/page/' })
const merged = remoteStore.exportLinks().bundle
remoteStore.add({ id: 'later', provider: 'mixkit', title: '稍后添加的收藏', sourceUrl: 'https://mixkit.co/free-stock-music/later/' })

const remote = 'https://example.test/personal.git'
const savedRemote = 'https://example.test/saved.git'
const syncRemote = 'https://example.test/sync.git'
const cnbRemote = 'https://cnb.cool/example/music.git'
const verifyUrl = 'https://cnb.cool/oauth2/device/verify?user_code=test-code'
const { musicSyncQrImage } = loadTs('../../electron/music/musicSyncQrImage.ts', import.meta.url)
const entry = path.join(temp, 'entry.cjs')
writeFileSync(entry, `const { app, ipcMain, shell } = require('electron')
app.setPath('userData', ${JSON.stringify(temp)})
app.setPath('sessionData', ${JSON.stringify(temp)})
app.setPath('music', ${JSON.stringify(temp)})
ipcMain.handle('music:canvas-context', () => ({ colorScheme: 'dark' }))
ipcMain.handle('music:shared-settings', () => ({ settings: {} }))
globalThis.setupReady = false
globalThis.remote = ${JSON.stringify(remote)}
globalThis.syncTargets = []
globalThis.readOnly = false
globalThis.hasGit = true
globalThis.qrState = 'waiting'
globalThis.qrStarts = 0
globalThis.qrCancels = 0
let startedSave
globalThis.saveStarted = new Promise(resolve => { startedSave = resolve })
const saveGate = new Promise(resolve => { globalThis.finishSave = resolve })
let startedSync
globalThis.syncStarted = new Promise(resolve => { startedSync = resolve })
const uploadGate = new Promise(resolve => { globalThis.finishUpload = resolve })
globalThis.oxlycMusicIntegration = {
  credentials() { throw Error('Unexpected credential request') },
  favoriteLinksTarget() {
    if (!globalThis.setupReady) throw Error('尚未设置仓库')
    return { remote: globalThis.remote, branch: 'music-favorites' }
  },
  async saveFavoriteLinksTarget({ remote, expectedRemote }) {
    if (expectedRemote !== globalThis.remote) throw Error('同步仓库已更改')
    if (remote === 'https://example.test/denied.git') throw Error('测试仓库保存失败')
    if (remote === ${JSON.stringify(syncRemote)}) {
      startedSave()
      await saveGate
    }
    globalThis.remote = remote
    return { remote, branch: 'music-favorites' }
  },
  favoriteLinksSetup(action) {
    if (action.remote !== globalThis.remote) throw Error('同步仓库已更改')
    if (action.kind === 'install') globalThis.hasGit = true
    if (action.kind === 'login') {
      if (action.token !== 'fixture-token') throw Error('访问令牌无效')
      globalThis.authorized = action.remote
    }
    return { gitInstalled: globalThis.hasGit, username: globalThis.authorized === action.remote ? 'cnb' : null }
  },
  favoriteLinksQr(sender, { remote, kind, id }) {
    if (kind === 'cancel') {
      globalThis.qrCancels++
      return { ok: true, state: 'cancelled' }
    }
    if (remote !== globalThis.remote || !sender.id) throw Error('同步仓库已更改')
    if (kind === 'start') {
      globalThis.qrStarts++
      globalThis.scan = id
      return { ok: true, state: 'waiting', retryInMs: 250, url: ${JSON.stringify(verifyUrl)}, image: ${JSON.stringify(musicSyncQrImage(verifyUrl))} }
    }
    if (globalThis.scan !== id) throw Error('无效的登录会话')
    if (globalThis.qrState === 'expired') throw Error('授权二维码已过期')
    if (globalThis.qrState === 'complete') globalThis.authorized = remote
    return { ok: true, state: globalThis.qrState, retryInMs: 250 }
  },
  async uploadFavoriteLinks(bundle, remote) {
    if (globalThis.denyAccess) throw Error('Git 推送失败：HTTP 403')
    globalThis.syncTargets.push(remote)
    globalThis.upload = bundle
    startedSync()
    await uploadGate
    return globalThis.readOnly
      ? { bundle: ${JSON.stringify(remoteStore.exportLinks().bundle)}, readOnly: true }
      : { bundle: ${JSON.stringify(merged)}, readOnly: false }
  },
}
shell.openExternal = async url => { globalThis.openedSource = url }
require(${JSON.stringify(path.resolve('resources/music-workbench/main.js'))})
`)
const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE
const app = await _electron.launch({ executablePath: require('electron'), args: [entry], env })
try {
  const page = await app.firstWindow()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.locator('#openFavorites').click()
  const all = page.locator('#favoriteCollections [data-collection="all"]')
  const panel = page.locator('#favoriteLinkSync')
  const status = page.locator('#favoriteLinkSyncStatus')
  const sync = panel.getByRole('button', { name: '同步音乐收藏', exact: true })
  const reload = panel.getByRole('button', { name: '重新读取仓库', exact: true })
  const remoteInput = page.locator('#favoriteLinksRemote')
  const branch = page.locator('#favoriteLinksTarget')
  const clickAll = count => all.click({ clickCount: count })
  const waitStatus = message => status.filter({ hasText: message }).waitFor()
  async function dragAcross(start, end = start) {
    const from = await start.boundingBox()
    const to = await end.boundingBox()
    assert.ok(from && to)
    await page.mouse.move(from.x + 12, from.y + from.height / 2)
    await page.mouse.down()
    await page.mouse.move(to.x + Math.min(to.width - 2, 100), to.y + to.height / 2, { steps: 10 })
    await page.mouse.up()
  }
  await dragAcross(page.locator('#favoritesPageTitle'))
  assert.equal(await page.evaluate(() => window.getSelection().toString()), '', 'Dragging on the favorites heading selected page text')
  await dragAcross(page.locator('.favorites-sidebar-heading strong'), page.locator('#favoriteList .result-track-info').last())
  assert.equal(await page.evaluate(() => window.getSelection().toString()), '', 'Dragging across categories and songs selected page text')
  assert.equal(await panel.isVisible(), false)
  await clickAll(5)
  assert.equal(await panel.isVisible(), false)
  await page.waitForTimeout(2100)
  await clickAll(1)
  assert.equal(await panel.isVisible(), false)
  await page.locator('#favoriteCollections [data-collection="default"]').click()
  await clickAll(1)
  assert.equal(await panel.isVisible(), false)
  await clickAll(5)
  await branch.filter({ hasText: '尚未设置仓库' }).waitFor()
  assert.equal(await remoteInput.isDisabled(), true)
  await app.evaluate(() => { globalThis.setupReady = true })
  await reload.click()
  await branch.filter({ hasText: 'music-favorites' }).waitFor()
  await sync.waitFor()
  assert.equal(await panel.getByRole('button').count(), 1)
  assert.equal(await remoteInput.inputValue(), remote)
  await dragAcross(remoteInput)
  assert.ok(await remoteInput.evaluate(input => input.selectionEnd > input.selectionStart), 'The repository URL should support mouse selection')
  await remoteInput.fill(savedRemote)
  await remoteInput.blur()
  await waitStatus('已保存')
  assert.equal(await app.evaluate(() => globalThis.remote), savedRemote)
  assert.deepEqual(await app.evaluate(() => globalThis.syncTargets), [])
  await page.locator('#backToSearchResults').click()
  await page.locator('#openFavorites').click()
  assert.equal(await panel.isVisible(), false)
  await clickAll(6)
  await branch.filter({ hasText: 'music-favorites' }).waitFor()
  assert.equal(await remoteInput.inputValue(), savedRemote)

  // Clicking sync must wait for the edited address to be saved.
  await remoteInput.fill('https://example.test/denied.git')
  await sync.click()
  await waitStatus('测试仓库保存失败')
  assert.deepEqual(await app.evaluate(() => globalThis.syncTargets), [])
  assert.equal(await app.evaluate(() => globalThis.remote), savedRemote)
  await remoteInput.fill(syncRemote)
  await sync.click()
  await waitStatus('正在检查仓库授权')
  assert.equal(await panel.getByRole('button', { name: '同步中…' }).isDisabled(), true)
  await app.evaluate(() => globalThis.saveStarted)
  assert.deepEqual(await app.evaluate(() => globalThis.syncTargets), [])
  await app.evaluate(() => globalThis.finishSave())
  const uploaded = await app.evaluate(async () => {
    await globalThis.syncStarted
    globalThis.finishUpload()
    return globalThis.upload
  })
  await waitStatus('本地新增 1 首。跳过 1 首')
  assert.deepEqual(await app.evaluate(() => globalThis.syncTargets), [syncRemote])
  assert.deepEqual(uploaded.items.map(item => item.track.audioUrl), [song.audioUrl])
  assert.deepEqual(uploaded.items[0].track, song)
  const sourceOnly = page.locator('#favoriteList .music-result-row').filter({ hasText: '仅有来源页' })
  await sourceOnly.waitFor()
  assert.equal(await sourceOnly.locator('.row-retry-download').count(), 0)
  assert.equal(await sourceOnly.locator('.row-save-as').isDisabled(), true)
  await sourceOnly.click({ button: 'right' })
  await page.locator('#visitTrackSource').waitFor()
  assert.equal(await page.locator('#trackFileMenu button:visible').count(), 1)
  await page.locator('#visitTrackSource').click()
  assert.equal(await app.evaluate(() => globalThis.openedSource), 'https://mixkit.co/free-stock-music/page/')
  await app.evaluate(() => { globalThis.openedSource = null })
  await sourceOnly.locator('.result-source-link').click()
  assert.equal(await app.evaluate(() => globalThis.openedSource), 'https://mixkit.co/free-stock-music/page/')
  const streamed = page.locator('#favoriteList .music-result-row').filter({ hasText: song.title })
  assert.equal(await streamed.locator('.row-retry-download').count(), 0)
  assert.equal(await streamed.locator('.music-result-play').isEnabled(), true)
  assert.equal(await streamed.locator('.row-save-as').isEnabled(), true)
  await streamed.click({ button: 'right' })
  await page.locator('#saveAndRevealTrack').waitFor()
  assert.equal(await page.locator('#favoriteDialog').isVisible(), false)
  await page.keyboard.press('Escape')
  await sync.click()
  await waitStatus('本地新增 0 首')
  await app.evaluate(() => { globalThis.readOnly = true })
  await sync.click()
  await waitStatus('当前账号仅有读取权限。已下载收藏，本地新增 1 首')
  await page.locator('#favoriteList .music-result-row').filter({ hasText: '稍后添加的收藏' }).waitFor()
  const changedRemote = 'https://example.test/changed.git'
  await app.evaluate((_electron, remote) => { globalThis.remote = remote }, changedRemote)
  await sync.click()
  await waitStatus('同步仓库已更改')
  assert.deepEqual(await app.evaluate(() => globalThis.syncTargets), [syncRemote, syncRemote, syncRemote])
  await reload.click()
  await sync.waitFor()
  assert.equal(await remoteInput.inputValue(), changedRemote)

  // A first-time CNB user only clicks Sync. Cancelling, timing out or
  // waiting for confirmation must never start a transfer.
  await app.evaluate(() => { globalThis.readOnly = false; globalThis.hasGit = false })
  await remoteInput.fill(cnbRemote)
  await sync.click()
  const access = page.locator('#favoriteAccess')
  await access.getByRole('button', { name: '安装 Git' }).click()
  const qr = access.getByRole('img', { name: 'CNB 仓库授权二维码' })
  await qr.waitFor()
  await qr.evaluate(img => img.decode())
  assert.equal(await qr.evaluate(img => img.naturalWidth), 208)
  assert.equal(await access.locator('#favoriteAccessRemote').textContent(), cnbRemote)
  await access.getByRole('button', { name: '在浏览器中授权' }).click()
  assert.equal(await app.evaluate(() => globalThis.openedSource), verifyUrl)
  await page.keyboard.press('Escape')
  await waitStatus('已取消同步')
  assert.equal(await app.evaluate(() => globalThis.qrCancels), 1)
  await app.evaluate(() => { globalThis.qrState = 'expired' })
  await sync.click()
  await access.getByRole('alert').filter({ hasText: '授权二维码已过期' }).waitFor()
  assert.equal(await app.evaluate(() => globalThis.syncTargets.length), 3)
  await app.evaluate(() => { globalThis.qrState = 'complete' })
  await access.getByRole('button', { name: '重新扫码' }).click()
  await waitStatus('已同步')
  assert.equal(await access.isVisible(), false)
  assert.deepEqual(await app.evaluate(() => globalThis.syncTargets), [syncRemote, syncRemote, syncRemote, cnbRemote])
  await sync.click()
  await waitStatus('已同步')
  assert.equal(await app.evaluate(() => globalThis.qrStarts), 3)
  assert.equal(await app.evaluate(() => globalThis.syncTargets.length), 5)

  await app.evaluate(() => { globalThis.denyAccess = true })
  await remoteInput.fill(changedRemote)
  await sync.click()
  await waitStatus('仓库授权失效或权限不足')
  await panel.getByRole('button', { name: '重新授权并同步' }).click()
  await access.getByLabel('仓库用户名').fill('fixture-user')
  await access.getByLabel('访问令牌').fill('fixture-token')
  await app.evaluate(() => { globalThis.denyAccess = false })
  await access.getByRole('button', { name: '登录并继续同步' }).click()
  await waitStatus('已同步')
  assert.equal(await page.locator('#favoriteToken').inputValue(), '')
  assert.equal(await app.evaluate(() => globalThis.syncTargets.at(-1)), changedRemote)
  await app.evaluate(() => { globalThis.qrState = 'waiting' })
  await remoteInput.fill(cnbRemote)
  await sync.click()
  await qr.waitFor()
  await app.evaluate((_electron, remote) => { globalThis.remote = remote }, changedRemote)
  await waitStatus('同步仓库已更改')
  await reload.waitFor()
  assert.equal(await access.isVisible(), false)
  assert.equal(await app.evaluate(() => globalThis.syncTargets.length), 6)
  await page.locator('#backToSearchResults').click()
  await page.locator('#openFavorites').click()
  assert.equal(await panel.isVisible(), false)
  assert.deepEqual(errors, [])
  console.log('PASS: one music sync button, link-only merge, read-only, Git install, QR cancellation, expiration, auto-resume, saved login and token fallback')
} finally { await app.close() }
