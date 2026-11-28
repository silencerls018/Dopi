// Build first. Runs the real Electron app with isolated projects/settings and no model calls.
import { _electron as electron } from 'playwright'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

process.env.PW_TEST_SCREENSHOT_NO_FONTS_READY = '1'
const require = createRequire(import.meta.url)
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const buildRoot = path.resolve(process.env.OXLYC_BROWSER_REMOVAL_BUILD_ROOT || root)
const temp = mkdtempSync(path.join(os.tmpdir(), 'oxlyc-browser-removal-'))
const output = path.join(temp, 'evidence')
const userData = path.join(temp, 'user-data')
mkdirSync(output, { recursive: true })
const entry = path.join(temp, 'main.cjs')
writeFileSync(entry, [
  "const {app,BrowserWindow,ipcMain}=require('electron');",
  'app.setAppPath(' + JSON.stringify(root) + ');',
  "BrowserWindow.prototype.show=function(){};app.on('browser-window-created',(_event,win)=>win.hide());",
  'global.__registeredChannels=[];const handle=ipcMain.handle.bind(ipcMain);',
  'ipcMain.handle=(channel,listener)=>{global.__registeredChannels.push(channel);return handle(channel,async(...args)=>{',
  "if(channel==='oxlyc:dreamina:status'||channel==='oxlyc:libtv:status')return{installed:false,loggedIn:false};",
  "if(channel==='oxlyc:bots:desktop'&&args[1]?.kind!=='work-state'){const q=args[1];if(q.kind==='prepare')return{profile:'oxlyc',storage:{'group-chats':{}}};if(q.method==='profiles.list')return{profiles:[],bot_mode_protocol:true};if(q.method==='profiles.sessions'||q.method==='session.list')return{sessions:[]};return{};}",
  'return listener(...args);});};require(' + JSON.stringify(path.join(buildRoot, 'dist-electron/main.js')) + ');',
].join('\n'))
const env = {
  ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1', OXLYC_DISABLE_CAPABILITY_CORE: '1',
  OXLYC_ELECTRON_USER_DATA_DIR: userData, OXLYC_SETTINGS_DIR: userData, OXLYC_PROJECTS_DIR: path.join(temp, 'projects'),
  HERMES_HOME: path.join(temp, 'hermes'), OXLYC_HERMES_PYTHON: path.join(temp, 'unconfigured-python.exe'),
  OXLYC_DESKTOP_REMOTE_DEBUGGING_PORT: '0',
}
delete env.ELECTRON_RUN_AS_NODE
delete env.VITE_DEV_SERVER_URL
delete env.OXLYC_DESKTOP_DEV
const app = await electron.launch({ executablePath: require('electron'), args: [entry], cwd: root, env })
let page
const errors = []
try {
  page = await app.firstWindow()
  page.setDefaultTimeout(20000)
  page.on('pageerror', error => errors.push(error.message))
  await page.waitForLoadState('domcontentloaded')
  await page.evaluate(async () => {
    const bridge = window.oxlycDesktop
    const id = 'browser-removal-check'
    await bridge.projects.create({ id, name: '浏览器移除验收', payload: {
      generationCanvas: { nodes: [], edges: [], groups: [], selectedNodeIds: [] },
      workbenchDocument: { version: 1, title: '验收', contentJson: { type: 'doc', content: [{ type: 'paragraph' }] }, updatedAt: Date.now() },
    } })
    const asset = await bridge.assets.importRemoteUrl({
      projectId: id, kind: 'browser-capture', fileName: 'legacy-capture.png',
      url: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jB7kAAAAASUVORK5CYII=',
    })
    const record = await bridge.projects.read(id)
    const result = { id: 'legacy-result', type: 'image', url: asset.data.url, createdAt: Date.now() }
    record.payload.generationCanvas.nodes = [{
      id: 'legacy-browser-asset', kind: 'asset', title: '已保存的网页图片', prompt: '',
      position: { x: 120, y: 140 }, status: 'success', result, history: [result],
      meta: { source: 'browser-asset', browserAssetId: 'old-capture' },
    }]
    await bridge.projects.save(id, record)
    localStorage.setItem('oxlyc:locale:v1', 'zh-CN')
    localStorage.setItem('oxlyc-color-scheme', 'dark')
    for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1']) localStorage.setItem(key, 'seen')
    location.hash = '/studio'
  })
  await page.reload()
  await page.locator('.oxlyc-library-page [data-project-card]').waitFor()
  assert.equal(await page.getByRole('button', { name: /^(打开)?浏览器$/ }).count(), 0)
  assert.deepEqual(await page.evaluate(() => ({
    browser: typeof window.oxlycDesktop.browser,
    chromeMenu: typeof window.oxlycDesktop.browserChromeMenu,
    assets: typeof window.oxlycDesktop.assets.list,
  })), { browser: 'undefined', chromeMenu: 'undefined', assets: 'function' })
  const browserChannels = await app.evaluate(({ ipcMain }) => [
    ...global.__registeredChannels, ...ipcMain.eventNames().map(String),
  ].filter(channel => channel.startsWith('browser:')))
  assert.deepEqual(browserChannels, [])
  await page.screenshot({ path: path.join(output, 'project-library.png') })

  await page.locator('[data-project-card] .library-project-cover').click()
  await page.locator('.workbench-shell__body[aria-busy="false"]').waitFor()
  await page.getByRole('button', { name: '画布', exact: true }).click()
  await page.locator('.generation-canvas-v2__stage').waitFor()
  await page.locator('.canvas-loading-boundary[aria-busy="false"]').waitFor()
  await page.locator('[data-node-id="legacy-browser-asset"]').first().waitFor()
  assert.equal(await page.getByRole('button', { name: /^(打开)?浏览器$/ }).count(), 0)
  const windowsBefore = app.windows().length
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('oxlyc-open-browser')))
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  assert.equal(app.windows().length, windowsBefore)
  assert.equal(await page.locator('.oxlyc-browser-dialog').count(), 0)
  await page.screenshot({ path: path.join(output, 'canvas.png') })

  const assetsButton = page.getByRole('button', { name: '素材库', exact: true }).first()
  await assetsButton.click()
  const assets = page.getByRole('region', { name: '浏览全部素材' })
  await assets.waitFor()
  assert.equal(await assets.getByRole('button', { name: '图片', exact: true }).isVisible(), true)
  // The picker deduplicates a project file referenced by a canvas node, using the node title.
  await assets.getByText('已保存的网页图片', { exact: true }).waitFor()
  const savedAssets = await page.evaluate(() => window.oxlycDesktop.assets.list({ projectId: 'browser-removal-check', limit: 20 }))
  assert.ok(savedAssets.items.some(asset => asset.name === 'legacy-capture.png' && asset.data.kind === 'browser-capture'))
  await page.screenshot({ path: path.join(output, 'assets-preserved.png') })
  await assetsButton.click()
  await page.getByRole('button', { name: '设置', exact: true }).first().click()
  await page.getByRole('dialog', { name: '设置', exact: true }).waitFor()
  assert.deepEqual(errors, [])
  writeFileSync(path.join(output, 'results.json'), JSON.stringify({ passed: true, errors, temp }, null, 2))
  console.log(JSON.stringify({ passed: true, checks: ['project library', 'canvas', 'removed preload and IPC', 'legacy canvas node', 'asset picker and saved capture', 'settings'], output }))
} catch (error) {
  await page?.screenshot({ path: path.join(output, 'failure.png'), timeout: 10000 }).catch(() => {})
  console.error('Desktop evidence:', output)
  throw error
} finally {
  await app.close()
}
