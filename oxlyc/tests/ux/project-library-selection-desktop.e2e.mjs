// Real desktop project-library navigation and drag selection, isolated registry, no model calls.
import { _electron as electron } from 'playwright'
import { expect } from 'playwright/test'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { createRequire } from 'node:module'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { botWebappView } from './helpers/hermesBotWebapp.mjs'

process.env.PW_TEST_SCREENSHOT_NO_FONTS_READY = '1'
const require = createRequire(import.meta.url)
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const temp = mkdtempSync(path.join(os.tmpdir(), 'oxlyc-library-selection-'))
const userData = path.join(temp, 'user-data')
const output = path.join(root, '.artifacts/project-library-selection-20261007')
mkdirSync(output, { recursive: true })
const entry = path.join(temp, 'main.cjs')
// Only replace the Hermes launch-ticket provider. Production IPC owns the real
// WebContentsView, its visibility, project binding, and disposal.
const bot = createServer((request, response) => {
  const url = new URL(request.url, 'http://localhost')
  if (url.pathname === '/webapp/launch') {
    // Match the real ticket page: commit the expected query after the local launch step.
    response.writeHead(200, { 'content-type': 'text/html' }).end(
      '<!doctype html><script>location.replace("/" + new URLSearchParams(location.hash.slice(1)).get("query"))</script>')
  } else if (url.pathname === '/') {
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
    response.end('<!doctype html><meta charset="utf-8"><label>BOT 草稿<textarea></textarea></label>')
  } else response.writeHead(404).end()
})
bot.listen(0, '127.0.0.1')
await once(bot, 'listening')
const botOrigin = 'http://127.0.0.1:' + bot.address().port
writeFileSync(entry, [
  "const {app,BrowserWindow,dialog,ipcMain}=require('electron');",
  "dialog.showOpenDialog=async()=>{throw new Error('Unexpected folder picker')};",
  'app.setAppPath(' + JSON.stringify(root) + ');',
  "app.commandLine.appendSwitch('disable-background-timer-throttling');app.commandLine.appendSwitch('disable-renderer-backgrounding');",
  "BrowserWindow.prototype.show=function(){};app.on('browser-window-created',(_event,win)=>win.hide());",
  'const handle=ipcMain.handle.bind(ipcMain);ipcMain.handle=(channel,listener)=>handle(channel,async(...args)=>{',
  "if(channel==='oxlyc:hermes:renderer-url')return 'oxlyc-local://hermes/index.html';",
  "if(channel==='oxlyc:dreamina:status'||channel==='oxlyc:libtv:status')return{installed:false,loggedIn:false};",
  'return listener(...args);});',
  'const pane = require(' + JSON.stringify(path.join(root, 'dist-electron/bots/botWebappPane.js')) + ');',
  'const register = pane.registerBotWebappPane;',
  'pane.registerBotWebappPane = () => register(async id => new URL(' + JSON.stringify(botOrigin + '/webapp/launch#query=') + ' + encodeURIComponent("?project=" + id)));',
  'require(' + JSON.stringify(path.join(root, 'dist-electron/main.js')) + ');',
].join('\n'))
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1', OXLYC_DISABLE_CAPABILITY_CORE: '1',
  OXLYC_ELECTRON_USER_DATA_DIR: userData, OXLYC_SETTINGS_DIR: userData, OXLYC_PROJECTS_DIR: path.join(temp, 'projects'),
  HERMES_HOME: path.join(temp, 'hermes'), OXLYC_HERMES_PYTHON: path.join(temp, 'unconfigured-python.exe'), OXLYC_DESKTOP_REMOTE_DEBUGGING_PORT: '0' }
delete env.ELECTRON_RUN_AS_NODE
delete env.VITE_DEV_SERVER_URL
delete env.OXLYC_DESKTOP_DEV
let app, page
const errors = []
try {
  app = await electron.launch({ executablePath: require('electron'), args: [entry], cwd: root, env })
  page = await app.firstWindow()
  page.setDefaultTimeout(15000)
  page.on('pageerror', error => errors.push(error.message))
  await page.waitForURL(url => url.protocol === 'file:' && url.pathname.endsWith('/index.html'), { waitUntil: 'domcontentloaded' })
  await page.evaluate(async () => {
    const doc = { type: 'doc', content: [{ type: 'paragraph' }] }
    for (const id of ['selection-a', 'selection-b']) await window.oxlycDesktop.projects.create({ id, name: '选字验收 ' + id.slice(-1).toUpperCase(), payload: {
      generationCanvas: { nodes: [], edges: [], groups: [], selectedNodeIds: [] },
      workbenchDocument: { version: 1, title: '独立主页验收', contentJson: doc, updatedAt: Date.now() },
    } })
    localStorage.setItem('oxlyc:locale:v1', 'zh-CN')
    localStorage.setItem('oxlyc-color-scheme', 'dark')
    for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1']) localStorage.setItem(key, 'seen')
    location.hash = '/studio'
  })
  await page.reload()
  await page.locator('.oxlyc-library-page').waitFor()
  await page.locator('[data-project-card]').first().waitFor()
  const title = page.locator('.oxlyc-library-heading__title')
  const description = page.locator('.oxlyc-library-heading__description')
  const from = await title.boundingBox(), to = await description.boundingBox()
  await page.mouse.move(from.x + 5, from.y + from.height / 2)
  await page.mouse.down()
  await page.mouse.move(to.x + Math.min(to.width - 5, 330), to.y + to.height / 2, { steps: 20 })
  await page.mouse.up()
  assert.equal(await page.evaluate(() => getSelection()?.toString()), '', 'homepage drag creates no browser text selection')
  assert.equal(await title.evaluate(el => getComputedStyle(el).userSelect), 'none')
  assert.equal(await page.locator('[data-project-card]').first().evaluate(el => getComputedStyle(el).userSelect), 'none')
  console.log('PASS native homepage drag: no browser text selection on titles, descriptions or project cards')

  const search = page.locator('.library-search input, input.library-search')
  await search.fill('选字验收')
  await search.press('Control+A')
  assert.deepEqual(await search.evaluate(el => [el.selectionStart, el.selectionEnd]), [0, 4])
  assert.equal(await search.evaluate(el => getComputedStyle(el).userSelect), 'text')
  assert.equal(await page.locator('[data-project-card]').count(), 2)
  console.log('PASS search input: typing, text selection and project filtering remain available')

  const name = page.locator('.library-project-info').getByText('选字验收 A', { exact: true })
  await name.dblclick()
  const rename = page.locator('.library-project-info input')
  await rename.waitFor()
  await rename.press('Control+A')
  assert.deepEqual(await rename.evaluate(el => [el.selectionStart, el.selectionEnd]), [0, 6])
  assert.equal(await rename.evaluate(el => getComputedStyle(el).userSelect), 'text')
  await rename.press('Escape')
  assert.equal(await page.locator('.library-project-info input').count(), 0)
  assert.deepEqual(errors, [])
  await page.screenshot({ path: path.join(output, 'home.png') })
  console.log('PASS project rename stays editable; isolated projects only; renderer has no page errors')

  await page.locator('[data-project-card]').filter({ hasText: '选字验收 A' }).locator('.library-project-cover').click()
  await page.locator('.workbench-shell__body[aria-busy="false"]').waitFor()
  const sidebar = page.getByRole('complementary', { name: '项目资源管理器', exact: true })
  const libraryButton = sidebar.getByRole('button', { name: '项目库', exact: true })
  const library = page.locator('.oxlyc-library-page')
  const navigationModes = ['画布', 'BOT 模式', '创作']
  const navigation = sidebar.getByRole('navigation', { name: '全局操作' })
  assert.deepEqual(await navigation.getByRole('button').evaluateAll(buttons => buttons.map(button => button.getAttribute('aria-label'))), [...navigationModes, '设置'])
  for (const mode of navigationModes) {
    const modeButton = sidebar.getByRole('button', { name: mode, exact: true })
    await modeButton.click()
    await library.waitFor({ state: 'detached' })
    assert.equal(await modeButton.getAttribute('aria-pressed'), 'true', `${mode} is active`)
    if (mode === '创作') {
      const device = await page.context().newCDPSession(page)
      try {
        // The supported 1100 × 720 window at 150% puts the AI panel below the editor.
        await device.send('Emulation.setDeviceMetricsOverride', { width: 733, height: 480, deviceScaleFactor: 1.5, mobile: false })
        const workspace = page.locator('.workbench-creation')
        // The assistant starts collapsed and opens on Dopi. The role picker lives in Crew BOT.
        await workspace.getByRole('button', { name: '展开创作助手', exact: true }).click()
        await workspace.getByRole('button', { name: '剧组 BOT', exact: true }).click()
        const rolePicker = workspace.getByRole('button', { name: '切换创作角色', exact: true })
        await workspace.evaluate(el => { el.scrollTop = el.scrollHeight })
        await rolePicker.click({ trial: true, timeout: 3000 })
        assert.ok(await workspace.evaluate(el => el.scrollTop > 0 && getComputedStyle(el).overflowY === 'auto'))
        assert.ok((await workspace.getByRole('button', { name: '星空背景', exact: true }).boundingBox()).height >= 32)
      } finally {
        await device.send('Emulation.clearDeviceMetricsOverride')
        await device.detach()
      }
    }
    let botPage, viewId
    if (mode === 'BOT 模式') {
      await page.locator('[data-hermes-bot-webapp="selection-a"]').waitFor()
      await expect.poll(() => botWebappView(app)).toMatchObject({ visible: true, origin: botOrigin })
      viewId = (await botWebappView(app)).id
      botPage = app.context().pages().find(p => p.url() === botOrigin + '/?project=selection-a')
      assert.ok(botPage, 'project A owns the loaded native BOT page')
      await botPage.getByRole('textbox', { name: 'BOT 草稿' }).fill('未发送的导航草稿')
    }
    for (const pinned of [false, true]) {
      // BOT keeps its content unobstructed with an icon-only rail. Pin the
      // shared sidebar on the project homepage where that control is exposed.
      if (botPage) {
        await libraryButton.click()
        await library.waitFor({ state: 'visible' })
      }
      await libraryButton.hover()
      if ((await sidebar.getAttribute('data-collapsed') === 'false') !== pinned) {
        await sidebar.getByRole('button', { name: '收起侧栏', exact: true }).click()
      }
      assert.equal(await sidebar.getAttribute('data-collapsed'), String(!pinned))
      if (botPage) {
        await modeButton.click()
        await expect.poll(() => botWebappView(app)).toMatchObject({ id: viewId, visible: true })
      }
      await libraryButton.click()
      await library.waitFor({ state: 'visible' })
      if (botPage) await expect.poll(() => botWebappView(app)).toMatchObject({ id: viewId, visible: false })
      assert.equal(await library.locator('[data-project-card]').count(), 2, `${mode} opens the project homepage`)
      assert.equal(await page.locator('.workbench-shell__workspace:visible').count(), 0, 'workspaces are hidden while the homepage is visible')
      assert.notEqual(await modeButton.getAttribute('aria-pressed'), 'true', 'homepage does not highlight a hidden mode')
      await libraryButton.click()
      await library.waitFor({ state: 'visible' })
      await modeButton.click()
      await library.waitFor({ state: 'detached' })
      assert.equal(await modeButton.getAttribute('aria-pressed'), 'true', 'selecting the same mode returns from the homepage')
      if (botPage) {
        await expect.poll(() => botWebappView(app)).toMatchObject({ id: viewId, visible: true })
        const draft = botPage.getByRole('textbox', { name: 'BOT 草稿' })
        assert.equal(await draft.inputValue(), '未发送的导航草稿')
        await draft.press('End')
        await draft.press('!')
        assert.equal(await draft.inputValue(), '未发送的导航草稿!')
        await draft.press('Backspace')
      }
    }
    await libraryButton.click()
    await library.waitFor({ state: 'visible' })
    console.log(`PASS ${mode}: project homepage from collapsed/pinned sidebar, repeated entry and return to mode`)
  }
  await page.screenshot({ path: path.join(output, 'all-modes-home.png') })
  await sidebar.getByRole('button', { name: 'BOT 模式', exact: true }).click()
  await libraryButton.click()
  await library.locator('[data-project-card]').filter({ hasText: '选字验收 B' }).locator('.library-project-cover').click()
  await library.locator('div[role="button"]').filter({ hasText: '1-1' }).click()
  await library.waitFor({ state: 'detached' })
  assert.equal(await sidebar.getByRole('button', { name: '画布', exact: true }).getAttribute('aria-pressed'), 'true', 'opening a scene from the BOT homepage enters generation')
  await expect.poll(() => botWebappView(app)).toBeNull()
  await sidebar.getByRole('button', { name: '素材库', exact: true }).click()
  assert.equal(await library.count(), 0, 'asset library retains its separate existing behavior')
  await sidebar.getByRole('button', { name: 'BOT 模式', exact: true }).click()
  await libraryButton.click()
  await library.getByRole('button', { name: /新建空白项目/ }).click()
  const folderName = page.getByRole('dialog', { name: '新建空白项目' }).getByRole('textbox')
  await folderName.fill('导航验收')
  await folderName.press('Enter')
  await folderName.waitFor({ state: 'detached' })
  await page.waitForURL(url => url.hash.includes('projectId=') && !url.hash.includes('selection-'))
  await page.locator('.workbench-shell__body[aria-busy="false"]').waitFor()
  assert.equal(await sidebar.getByRole('button', { name: '创作', exact: true }).getAttribute('aria-pressed'), 'true', 'creating a project from the BOT homepage enters creation')
  await expect.poll(() => botWebappView(app)).toBeNull()
  assert.deepEqual(errors, [])
  writeFileSync(path.join(output, 'results.json'), JSON.stringify({ passed: true, navigationModes, collapsedAndPinned: true, botWebContentsViewPreserved: true, openSceneAndCreateProject: true, errors, temp }, null, 2))
} catch (error) {
  await page?.screenshot({ path: path.join(output, 'failure.png'), timeout: 10000 }).catch(() => {})
  throw error
} finally {
  try { await app?.close() } finally { bot.closeAllConnections(); bot.close() }
}
