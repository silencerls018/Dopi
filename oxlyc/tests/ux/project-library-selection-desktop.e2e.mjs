// Real desktop project-library navigation and drag selection, isolated registry, no model calls.
import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'

process.env.PW_TEST_SCREENSHOT_NO_FONTS_READY = '1'
const require = createRequire(import.meta.url)
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const temp = mkdtempSync(path.join(os.tmpdir(), 'oxlyc-library-selection-'))
const userData = path.join(temp, 'user-data')
const output = path.join(root, '.artifacts/project-library-selection-20261007')
mkdirSync(output, { recursive: true })
const entry = path.join(temp, 'main.cjs')
writeFileSync(entry, [
  "const {app,BrowserWindow,dialog,ipcMain}=require('electron');",
  'dialog.showOpenDialog=async()=>({canceled:false,filePaths:[' + JSON.stringify(temp) + ']});',
  'app.setAppPath(' + JSON.stringify(root) + ');',
  "app.commandLine.appendSwitch('disable-background-timer-throttling');app.commandLine.appendSwitch('disable-renderer-backgrounding');",
  "BrowserWindow.prototype.show=function(){};app.on('browser-window-created',(_event,win)=>win.hide());",
  'const handle=ipcMain.handle.bind(ipcMain);ipcMain.handle=(channel,listener)=>handle(channel,async(...args)=>{',
  "if(channel==='oxlyc:dreamina:status'||channel==='oxlyc:libtv:status')return{installed:false,loggedIn:false};",
  "if(channel==='oxlyc:bots:desktop'&&args[1]?.kind!=='work-state'){const q=args[1];if(q.kind==='prepare')return{profile:'oxlyc',storage:{'group-chats':{}}};if(q.method==='profiles.list')return{profiles:[],bot_mode_protocol:true};if(q.method==='profiles.sessions'||q.method==='session.list')return{sessions:[]};return{};}",
  'return listener(...args);});require(' + JSON.stringify(path.join(root, 'dist-electron/main.js')) + ');',
].join('\n'))
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1', OXLYC_DISABLE_CAPABILITY_CORE: '1',
  OXLYC_ELECTRON_USER_DATA_DIR: userData, OXLYC_SETTINGS_DIR: userData, OXLYC_PROJECTS_DIR: path.join(temp, 'projects'),
  HERMES_HOME: path.join(temp, 'hermes'), OXLYC_HERMES_PYTHON: path.join(temp, 'unconfigured-python.exe'), OXLYC_DESKTOP_REMOTE_DEBUGGING_PORT: '0' }
delete env.ELECTRON_RUN_AS_NODE
delete env.VITE_DEV_SERVER_URL
delete env.OXLYC_DESKTOP_DEV
const app = await electron.launch({ executablePath: require('electron'), args: [entry], cwd: root, env })
let page
const errors = []
try {
  page = await app.firstWindow()
  page.setDefaultTimeout(15000)
  page.on('pageerror', error => errors.push(error.message))
  await page.waitForLoadState('domcontentloaded')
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
    let embedded
    if (mode === 'BOT 模式') {
      const iframe = await page.locator('iframe[title="Hermes 官方 Bots 与群聊"]').elementHandle()
      embedded = await iframe.contentFrame()
      await embedded.waitForLoadState('load')
      await embedded.evaluate(() => { window.__libraryNavigationIdentity = 'preserved' })
    }
    for (const pinned of [false, true]) {
      await libraryButton.hover()
      if ((await sidebar.getAttribute('data-collapsed') === 'false') !== pinned) {
        await sidebar.getByRole('button', { name: '收起侧栏', exact: true }).click()
      }
      assert.equal(await sidebar.getAttribute('data-collapsed'), String(!pinned))
      await libraryButton.click()
      await library.waitFor({ state: 'visible' })
      assert.equal(await library.locator('[data-project-card]').count(), 2, `${mode} opens the project homepage`)
      assert.equal(await page.locator('.workbench-shell__workspace:visible').count(), 0, 'workspaces are hidden while the homepage is visible')
      assert.notEqual(await modeButton.getAttribute('aria-pressed'), 'true', 'homepage does not highlight a hidden mode')
      await libraryButton.click()
      await library.waitFor({ state: 'visible' })
      await modeButton.click()
      await library.waitFor({ state: 'detached' })
      assert.equal(await modeButton.getAttribute('aria-pressed'), 'true', 'selecting the same mode returns from the homepage')
      if (embedded) {
        assert.equal(embedded.isDetached(), false, 'BOT iframe stays mounted through homepage navigation')
        assert.equal(await embedded.evaluate(() => window.__libraryNavigationIdentity), 'preserved', 'BOT iframe is not reloaded')
        await page.locator('iframe[title="Hermes 官方 Bots 与群聊"]').waitFor({ state: 'visible' })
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
  assert.equal(await page.locator('iframe[title="Hermes 官方 Bots 与群聊"]').count(), 0)
  await sidebar.getByRole('button', { name: '素材库', exact: true }).click()
  assert.equal(await library.count(), 0, 'asset library retains its separate existing behavior')
  await sidebar.getByRole('button', { name: 'BOT 模式', exact: true }).click()
  await libraryButton.click()
  await library.getByRole('button', { name: /新建空白项目/ }).click()
  await page.getByRole('button', { name: '跳过', exact: true }).click()
  const folderName = page.getByRole('dialog', { name: '项目文件夹名称' }).getByRole('textbox')
  await folderName.fill('导航验收')
  await folderName.press('Enter')
  await page.getByRole('button', { name: '跳过', exact: true }).waitFor({ state: 'detached' })
  await page.locator('.workbench-shell__body[aria-busy="false"]').waitFor()
  assert.equal(await sidebar.getByRole('button', { name: '创作', exact: true }).getAttribute('aria-pressed'), 'true', 'creating a project from the BOT homepage enters creation')
  assert.equal(await page.locator('iframe[title="Hermes 官方 Bots 与群聊"]').count(), 0)
  assert.deepEqual(errors, [])
  writeFileSync(path.join(output, 'results.json'), JSON.stringify({ passed: true, navigationModes, collapsedAndPinned: true, botIframePreserved: true, openSceneAndCreateProject: true, errors, temp }, null, 2))
} catch (error) {
  await page?.screenshot({ path: path.join(output, 'failure.png'), timeout: 10000 }).catch(() => {})
  throw error
} finally { await app.close() }
