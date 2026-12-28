import { _electron as electron } from 'playwright'
import { createNextCanvasScene } from './helpers/canvasScenes.mjs'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
const require = createRequire(import.meta.url)
const root = process.cwd()
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-canvas-settings-'))
const userData = path.join(temp, 'user-data')
const output = path.join(root, '.artifacts/canvas-generation-settings')
fs.mkdirSync(userData, { recursive: true }); fs.mkdirSync(output, { recursive: true })
const { CURRENT_CATALOG_VERSION } = require(path.join(root, 'dist-electron/catalog/types.js'))
const now = new Date().toISOString()
const models = [
  { modelKey: 'seedream-4.5', labelZh: 'Seedream 4.5', kind: 'image', meta: { archetypeId: 'seedream-4.5', canonicalModelId: 'image-other' } },
  { modelKey: 'gpt-image-2', labelZh: 'GPT Image 2', kind: 'image', meta: { archetypeId: 'gpt-image-2', canonicalModelId: 'image-favorite' } },
  { modelKey: 'seedance-2', labelZh: 'Seedance 2', kind: 'video', meta: { archetypeId: 'seedance-2', canonicalModelId: 'video-favorite' } },
].map(model => ({ ...model, vendorKey: 'canvas-test', enabled: true, createdAt: now, updatedAt: now }))
fs.writeFileSync(path.join(userData, 'model-catalog.json'), JSON.stringify({ version: CURRENT_CATALOG_VERSION,
  vendors: [{ key: 'canvas-test', name: '测试 API', enabled: true, authType: 'bearer', baseUrlHint: 'http://127.0.0.1:9/v1', createdAt: now, updatedAt: now }],
  models, mappings: [], apiKeysByVendor: { 'canvas-test': { vendorKey: 'canvas-test', apiKey: 'test-only', enc: 'plain', enabled: true, createdAt: now, updatedAt: now } },
}))
const entry = path.join(temp, 'main.cjs')
fs.writeFileSync(entry, [
  "const {app,BrowserWindow,ipcMain}=require('electron');",
  'app.setAppPath(' + JSON.stringify(root) + ');',
  "app.commandLine.appendSwitch('disable-background-timer-throttling');app.commandLine.appendSwitch('disable-renderer-backgrounding');",
  "BrowserWindow.prototype.show=function(){};app.on('browser-window-created',(_event,win)=>win.hide());",
  "global.__assetCalls={};const handle=ipcMain.handle.bind(ipcMain);ipcMain.handle=(channel,fn)=>handle(channel,(...args)=>{if(channel.includes('list-files')||channel==='oxlyc:assets:list')global.__assetCalls[channel]=(global.__assetCalls[channel]||0)+1;return fn(...args)});",
  'require(' + JSON.stringify(path.join(root, 'dist-electron/main.js')) + ');',
].join('\n'))
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1', OXLYC_DISABLE_CAPABILITY_CORE: '1',
  OXLYC_ELECTRON_USER_DATA_DIR: userData, OXLYC_SETTINGS_DIR: userData, OXLYC_PROJECTS_DIR: path.join(temp, 'projects'),
  HERMES_HOME: path.join(temp, 'hermes'), OXLYC_HERMES_PYTHON: path.join(temp, 'no-python.exe') }
delete env.VITE_DEV_SERVER_URL; delete env.OXLYC_DESKTOP_DEV
let app, page
const errors = []
async function start() {
  app = await electron.launch({ executablePath: require('electron'), args: [entry, '--user-data-dir=' + userData], cwd: root, env })
  page = await app.firstWindow(); page.setDefaultTimeout(15000)
  page.on('pageerror', error => errors.push(error.message))
  // Opening a project reloads the page. Wait for Electron's initial loadURL
  // to finish first, including when restarting with an existing project.
  await page.waitForURL(url => url.protocol === 'file:' && url.pathname.endsWith('/index.html'), { waitUntil: 'load' })
  await app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0].setSize(1440, 1000))
}
const dialog = () => page.getByRole('dialog', { name: '画布生成设定', exact: true })
async function settings() { await page.getByRole('button', { name: '画布生成设定', exact: true }).click(); await dialog().waitFor() }
async function openProject() {
  await page.evaluate(() => { location.hash = '/studio?projectId=canvas-settings-test' }); await page.reload()
  await page.locator('[data-node-id="video-node"]').waitFor()
}
async function saved() { return page.evaluate(() => window.oxlycDesktop.projects.read('canvas-settings-test')) }
try {
  await start()
  const seed = await page.evaluate(() => {
    localStorage.setItem('oxlyc:locale:v1', 'zh-CN'); localStorage.setItem('oxlyc-color-scheme', 'dark')
    localStorage.setItem('oxlyc.model-favorites.v1', JSON.stringify(['image-favorite', 'video-favorite']))
    for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1', 'oxlyc:canvas-gesture-hint:v1']) localStorage.setItem(key, 'seen')
    const nodes = ['image', 'video'].map((kind,index) => ({ id: kind + '-node', kind, categoryId: 'shots', title: kind + ' 验收节点',
      position: { x: 140 + index * 500, y: 160 }, size: { width: 400, height: 240 }, prompt: '保留提示词', references: [], history: [], status: 'idle',
      meta: kind === 'video' ? { modelKey: 'seedance-2', modelVendor: 'canvas-test', duration: 9 } : {} }))
    nodes.push({ ...nodes[1], id: 'timed-video-node', title: '1-2 宴会大厅 · 镜1 惊醒与试探（13s）', position: { x: 1160, y: 160 } })
    for (let i = 0; i < 180; i++) nodes.push({ id: 'asset-' + i, kind: 'asset', categoryId: 'props', title: '素材 ' + i, createdAt: 1700000000000 + i,
      position: { x: 100 + i % 10 * 300, y: 100 + Math.floor(i / 10) * 260 }, size: { width: 240, height: 180 },
      result: { id: 'r-' + i, type: 'image', url: 'oxlyc-local://asset/canvas-settings-test/assets/imported/asset-' + i + '.png', createdAt: 1700000000000 + i },
      meta: i >= 170 ? { visualTag: ['character', 'scene', 'prop'][i % 3] } : {}, status: 'success' })
    return window.oxlycDesktop.projects.create({ id: 'canvas-settings-test', name: '画布设定验收', version: 2,
      payload: { generationCanvas: { nodes, edges: [], groups: [], selectedNodeIds: [] } } })
  })
  const mediaDir = path.join(seed.lastKnownRootPath, 'assets', 'imported')
  fs.mkdirSync(mediaDir, { recursive: true })
  const png = await page.screenshot({ clip: { x: 0, y: 0, width: 128, height: 96 } })
  for (let i = 0; i < 180; i++) fs.writeFileSync(path.join(mediaDir, 'asset-' + i + '.png'), png)
  await openProject()
  await settings()
  assert.match(await dialog().getByRole('button', { name: '默认模型', exact: true }).textContent(), /GPT Image 2/)
  await page.screenshot({ path: path.join(output, 'settings-dark.png') })
  await dialog().getByRole('tab', { name: '视频设定', exact: true }).click()
  await dialog().getByRole('button', { name: '生成模式', exact: true }).waitFor()
  assert.match(await dialog().getByRole('button', { name: '生成模式', exact: true }).textContent(), /全能参考/)
  const autoDuration = () => dialog().getByRole('button', { name: '自动', exact: true })
  assert.equal(await autoDuration().getAttribute('aria-pressed'), 'true')
  const untimedDuration = (await saved()).payload.generationCanvas.nodes.find(node => node.id === 'video-node').meta.duration
  assert.equal(untimedDuration, 9)
  await dialog().getByRole('button', { name: /保存并应用到已有节点/ }).click()
  await page.waitForFunction(async () => {
    const record = await window.oxlycDesktop.projects.read('canvas-settings-test')
    const canvas = record.payload.generationCanvas
    return canvas.generationDefaults?.video?.videoDurationFromTitle === true &&
      canvas.nodes.find(node => node.id === 'timed-video-node')?.meta.duration === 13
  })
  assert.equal((await saved()).payload.generationCanvas.nodes.find(node => node.id === 'video-node').meta.duration, untimedDuration)

  await settings()
  await dialog().getByRole('tab', { name: '视频设定', exact: true }).click()
  await autoDuration().click()
  const duration = dialog().getByRole('spinbutton').first()
  await duration.fill('8')
  await dialog().getByRole('button', { name: '一次生成', exact: true }).click()
  await page.getByRole('option', { name: '2 份', exact: true }).click()
  await dialog().getByRole('combobox', { name: '生成音频', exact: true }).selectOption('false')
  await page.screenshot({ path: path.join(output, 'settings-video-dark.png') })
  await dialog().getByRole('button', { name: /保存并应用到已有节点/ }).click()
  await page.waitForTimeout(1300)
  const record = await saved()
  assert.equal(record.payload.generationCanvas.generationDefaults.video.archetype.modeId, 'omni')
  assert.equal(record.payload.generationCanvas.generationDefaults.image.modelKey, 'gpt-image-2')
  const applied = record.payload.generationCanvas.nodes.find(node => node.id === 'video-node')
  assert.equal(applied.meta.duration, 8)
  assert.equal(applied.meta.generate_audio, false)
  assert.equal(applied.meta.generationVariantCount, 2)
  assert.equal(applied.prompt, '保留提示词')
  assert.deepEqual(applied.references, [])
  // The real video prompt editor opens the actual @ extension and virtualized picker.
  const video = page.locator('[data-node-id="video-node"]')
  await video.click()
  // Selecting the video may already have replaced its read-only preview with the editor.
  const prompt = video.locator('.node-inline-composer__prompt-preview:visible,[contenteditable=true]:visible').first()
  await prompt.click()
  const editor = video.locator('[contenteditable="true"]').first()
  await editor.click(); await page.keyboard.press('Control+End');
  await editor.press('@')
  const mentions = page.locator('[data-mention-list]'); await mentions.waitFor()
  await page.waitForFunction(() => [...document.querySelectorAll('[data-mention-item] img')].some(image => image.complete && image.naturalWidth > 0), undefined, { timeout: 30000 })
  assert.equal(await mentions.locator('[data-mention-kind="image"]').getAttribute('aria-selected'), 'true')
  assert.ok(await mentions.locator('[data-mention-item]').count() < 80, 'Only visible @ grid rows mount')
  const first = await mentions.locator('[data-mention-item]').first().getAttribute('data-mention-item')
  assert.equal(first, 'canvas:asset-179', 'Latest result comes first regardless of its category')
  await mentions.locator('[data-picker-scope="canvas"]').click()
  assert.equal(await mentions.locator('[data-picker-scope="canvas"]').getAttribute('aria-pressed'), 'true')
  for (const tag of ['character','scene','prop']) {
    await mentions.locator('.rp-filters select').selectOption(tag)
    await mentions.locator('[data-mention-group="canvas"]').first().waitFor()
  }
  await page.screenshot({ path: path.join(output, 'mentions-dark.png') })
  await page.keyboard.press('Escape')
  // Select two actual canvas references; neither may change the manual video mode.
  for (const index of [169,168]) {
    await editor.click(); await page.keyboard.press('Control+End'); await page.keyboard.type(' @')
    await mentions.waitFor()
    await mentions.locator('[data-mention-item="canvas:asset-' + index + '"]').click()
    await mentions.waitFor({ state: 'detached' })
  }
  await page.waitForTimeout(1000)
  const referenced = (await saved()).payload.generationCanvas
  assert.equal(referenced.edges.filter(edge => edge.target === 'video-node').length, 2)
  assert.equal(referenced.nodes.find(node => node.id === 'video-node').meta.archetype.modeId, 'omni')
  // Follow the requested prompt right-click > Add media path.
  await editor.click({ button: 'right' })
  await page.getByRole('menuitem', { name: '添加素材', exact: true }).click()
  const browser = page.getByRole('dialog', { name: '浏览全部素材', exact: true }); await browser.waitFor()
  await browser.locator('[data-virtual-asset-grid]').waitFor()
  const count = await browser.locator('[data-virtual-asset-grid] button').count()
  assert.ok(count < 180, 'Full browser mounts only visible rows')
  await page.screenshot({ path: path.join(output, 'browser-dark.png') })
  const firstCalls = await app.evaluate(() => global.__assetCalls)
  await browser.getByRole('button', { name: '关闭全部素材', exact: true }).click()
  await editor.click({ button: 'right' })
  await page.getByRole('menuitem', { name: '添加素材', exact: true }).click()
  await browser.waitFor()
  const secondCalls = await app.evaluate(() => global.__assetCalls)
  assert.equal(secondCalls['oxlyc:workspace:list-files'], firstCalls['oxlyc:workspace:list-files'], 'Reopening reuses project file scan')
  fs.writeFileSync(path.join(mediaDir, 'fresh-added.png'), png)
  await browser.getByRole('button', { name: '刷新素材', exact: true }).click()
  await browser.getByRole('button', { name: 'fresh-added.png', exact: false }).waitFor()
  await browser.getByRole('button', { name: '关闭全部素材', exact: true }).click()
  // A genuinely new node created through the canvas context menu inherits these choices.
  await page.locator('.generation-canvas-v2__stage').click({ button: 'right', position: { x: 120, y: 130 } })
  await page.getByRole('menuitem', { name: '添加视频节点', exact: true }).click()
  await page.waitForTimeout(1100)
  const afterAdd = (await saved()).payload.generationCanvas
  const added = afterAdd.nodes.find(node => node.kind === 'video' && !['video-node', 'timed-video-node'].includes(node.id))
  assert.ok(added)
  assert.equal(added.meta.duration, 8)
  assert.equal(added.meta.generate_audio, false)
  assert.equal(added.meta.generationVariantCount, 2)
  assert.equal(added.meta.archetype.modeId, 'omni')
  // Save the same real dialogs in light mode, then restart and verify persisted defaults.
  await page.evaluate(() => { localStorage.setItem('oxlyc-color-scheme', 'light') }); await page.reload()
  await settings(); await page.screenshot({ path: path.join(output, 'settings-light.png') }); await dialog().getByRole('button', { name: '关闭', exact: true }).click()
  await video.click()
  await prompt.click()
  await editor.click(); await page.keyboard.press('Control+End'); await page.keyboard.type(' @')
  await mentions.waitFor()
  await mentions.locator('[data-picker-scope="current"]').click()
  assert.equal(await mentions.locator('[data-mention-group="current"]').count(), 2)
  await mentions.locator('[data-picker-scope="canvas"]').click()
  await page.screenshot({ path: path.join(output, 'mentions-light.png') })
  await page.keyboard.press('Escape')
  await video.getByRole('button', { name: /加参考/ }).first().click()
  await page.getByRole('button', { name: '浏览全部素材', exact: true }).click()
  await browser.waitFor()
  await page.screenshot({ path: path.join(output, 'browser-light.png') })
  await browser.getByRole('button', { name: '关闭全部素材', exact: true }).click()
  // A newly created independent canvas must start without the first canvas's saved defaults.
  await createNextCanvasScene(page, 1, '1-2')
  await page.waitForTimeout(1100)
  assert.equal((await saved()).payload.generationCanvas.generationDefaults, undefined)
  await settings()
  await dialog().getByRole('tab', { name: '视频设定', exact: true }).click()
  assert.equal(await autoDuration().getAttribute('aria-pressed'), 'true')
  await autoDuration().click()
  assert.equal(await dialog().getByRole('spinbutton').first().inputValue(), '5')
  assert.match(await dialog().getByRole('button', { name: '一次生成', exact: true }).textContent(), /1 份/)
  await dialog().getByRole('button', { name: '关闭', exact: true }).click()
  await page.getByRole('button', { name: '项目库', exact: true }).click()
  if (!await page.getByRole('button', { name: '1-1', exact: true }).count()) await page.getByRole('button', { name: '画布设定验收', exact: true }).first().click()
  await page.getByRole('button', { name: '1-1', exact: true }).click()
  await video.waitFor({ state: 'visible' })
  await app.close(); await start(); await openProject(); await settings()
  await dialog().getByRole('tab', { name: '视频设定', exact: true }).click()
  assert.equal(await autoDuration().getAttribute('aria-pressed'), 'false')
  assert.match(await dialog().getByRole('button', { name: '生成模式', exact: true }).textContent(), /全能参考/)
  assert.deepEqual(errors, [])
  fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify({ passed: true, realElectron: true, isolatedUserData: userData,
    restartPersistence: true, independentCanvasDefaults: true, refreshDiscoversNewFile: true, bulkApply: true, titleDuration: true, newNodeInheritance: true, twoReferencesKeepOmni: true, promptContextMenu: true, lightAndDark: true, assets: 180, mountedBrowserItems: count, scanCallsAfterFirstOpen: firstCalls, scanCallsAfterReopen: secondCalls }, null, 2))
  console.log('PASS: production Electron settings, automatic title duration, fixed override, @ media, asset refresh and restart persistence')
} catch (error) {
  fs.writeFileSync(path.join(output,'failure-errors.json'),JSON.stringify(errors));
  if (page) { await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {}); fs.writeFileSync(path.join(output,'failure.txt'), await page.locator('body').innerText().catch(() => '')) }
  throw error
} finally { if (app) await app.close().catch(() => {}) }
