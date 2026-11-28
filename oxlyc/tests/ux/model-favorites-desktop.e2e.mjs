// Full production Electron app, isolated model catalog/projects; no generation requests.
import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'

const require = createRequire(import.meta.url)
const root = process.cwd()
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-model-favorites-'))
const userData = path.join(temp, 'user-data')
const output = path.join(root, '.artifacts/model-favorites-desktop')
fs.mkdirSync(userData, { recursive: true })
fs.mkdirSync(output, { recursive: true })
const kinds = ['image', 'video', 'audio']
const { CURRENT_CATALOG_VERSION } = require(path.join(root, 'dist-electron/catalog/types.js'))
const now = new Date().toISOString()
const models = kinds.flatMap(kind => Array.from({ length: 32 }, (_, index) => ({
  vendorKey: 'favorites-test', modelKey: `${kind}-${index}`, labelZh: `${kind} 测试模型 ${index}`,
  kind, enabled: true, meta: { canonicalModelId: `${kind}-favorite-${index}` }, createdAt: now, updatedAt: now,
})))
fs.writeFileSync(path.join(userData, 'model-catalog.json'), JSON.stringify({
  version: CURRENT_CATALOG_VERSION,
  vendors: [{ key: 'favorites-test', name: '收藏测试 API', enabled: true, authType: 'bearer', baseUrlHint: 'http://127.0.0.1:9/v1', createdAt: now, updatedAt: now }],
  models, mappings: [],
  apiKeysByVendor: { 'favorites-test': { vendorKey: 'favorites-test', apiKey: 'isolated-fake-key', enc: 'plain', enabled: true, createdAt: now, updatedAt: now } },
}))
const entry = path.join(temp, 'main.cjs')
fs.writeFileSync(entry, `
const {app,BrowserWindow}=require('electron');
app.setAppPath(${JSON.stringify(root)});
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
BrowserWindow.prototype.show=function(){};
app.on('browser-window-created',(_event,win)=>win.hide());
require(${JSON.stringify(path.join(root, 'dist-electron/main.js'))});
`)
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1', OXLYC_DISABLE_CAPABILITY_CORE: '1',
  OXLYC_ELECTRON_USER_DATA_DIR: userData, OXLYC_SETTINGS_DIR: userData, OXLYC_PROJECTS_DIR: path.join(temp, 'projects'),
  HERMES_HOME: path.join(temp, 'hermes'), OXLYC_HERMES_PYTHON: path.join(temp, 'unconfigured-python.exe') }
delete env.VITE_DEV_SERVER_URL
delete env.OXLYC_DESKTOP_DEV
const launch = () => electron.launch({ executablePath: require('electron'), args: [entry, `--user-data-dir=${userData}`], cwd: root, env })
let app
let page
const errors = []
async function start() {
  app = await launch()
  page = await app.firstWindow()
  page.setDefaultTimeout(15000)
  page.on('pageerror', error => errors.push(error.message))
  await page.waitForLoadState('domcontentloaded')
}
async function openModel(kind) {
  await page.evaluate(kind => { location.hash = `/studio?projectId=favorites-${kind}` }, kind)
  await page.reload()
  const node = page.locator(`[data-node-id="favorites-${kind}-node"]`)
  await node.waitFor()
  await node.click()
  const preview = node.locator('.node-inline-composer__prompt-preview')
  if (await preview.count()) await preview.click()
  await node.getByRole('button', { name: '模型', exact: true }).click()
  await page.getByRole('option').first().waitFor()
}
try {
  await start()
  await page.evaluate(kinds => {
    localStorage.setItem('oxlyc:locale:v1', 'zh-CN')
    localStorage.setItem('oxlyc-color-scheme', 'dark')
    for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1', 'oxlyc:canvas-gesture-hint:v1']) localStorage.setItem(key, 'seen')
    for (const kind of kinds) {
      const node = { id: `favorites-${kind}-node`, kind, categoryId: 'shots', title: `${kind} 收藏验收`, position: { x: 250, y: 200 },
        size: { width: 420, height: 240 }, prompt: '保留提示词和当前模型', references: [], history: [], status: 'idle',
        meta: { modelKey: `${kind}-0`, modelVendor: 'favorites-test', vendor: 'favorites-test' } }
      window.oxlycDesktop.projects.create({ id: `favorites-${kind}`, name: `${kind} 收藏验收`, version: 2,
        payload: { generationCanvas: { nodes: [node], edges: [], groups: [], selectedNodeIds: [node.id] } } })
    }
    location.hash = '/studio'
  }, kinds)
  await page.reload()
  for (const kind of kinds) {
    await openModel(kind)
    await page.getByRole('button', { name: `收藏 ${kind} 测试模型 31`, exact: true }).click()
    assert.match(await page.getByRole('option').first().textContent(), new RegExp(`${kind} 测试模型 31`))
    assert.equal(await page.getByRole('option').count(), 32)
    await page.screenshot({ path: path.join(output, `${kind}-favorite.png`) })
    await page.keyboard.press('Escape')
    const trigger = page.locator(`[data-node-id="favorites-${kind}-node"]`).getByRole('button', { name: '模型', exact: true })
    assert.match(await trigger.textContent(), new RegExp(`${kind} 测试模型 0`), 'Starring must not select another model')
  }
  await app.close()
  await start()
  for (const kind of kinds) {
    await openModel(kind)
    assert.equal(await page.getByRole('button', { name: `取消收藏 ${kind} 测试模型 31`, exact: true }).getAttribute('aria-pressed'), 'true')
    assert.match(await page.getByRole('option').first().textContent(), new RegExp(`${kind} 测试模型 31`))
    await page.keyboard.press('Escape')
  }
  assert.deepEqual(errors, [])
  fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify({ passed: true, restartPersistence: true, kinds, isolatedUserData: userData }, null, 2))
  console.log('PASS: full Electron startup, real image/video/audio nodes, API catalog favorites and persistence after app restart')
} catch (error) {
  if (page) {
    await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {})
    fs.writeFileSync(path.join(output, 'failure.txt'), await page.locator('body').innerText().catch(() => ''))
  }
  throw error
} finally {
  if (app) await app.close().catch(() => {})
}
