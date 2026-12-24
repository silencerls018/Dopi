// Built Electron renderer, disposable data, real selection gestures; no model calls.
/* global window, document, location, getComputedStyle */
import { _electron } from 'playwright'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'

process.env.PW_TEST_SCREENSHOT_NO_FONTS_READY = '1'
const require = createRequire(import.meta.url)
const root = process.cwd()
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-selection-dimming-'))
const settings = path.join(temp, 'user-data')
const output = path.join(root, '.artifacts/selection-dimming-desktop')
fs.mkdirSync(output, { recursive: true })
const entry = path.join(temp, 'main.cjs')
fs.writeFileSync(entry, `const {app,BrowserWindow,ipcMain}=require('electron');
app.setAppPath(${JSON.stringify(root)});
BrowserWindow.prototype.show=function(){};
app.on('browser-window-created',(_event,win)=>win.hide());
const handle=ipcMain.handle.bind(ipcMain);
ipcMain.handle=(channel,listener)=>handle(channel,async(...args)=>{
  if(channel==='oxlyc:dreamina:status'||channel==='oxlyc:libtv:status')return{installed:false,loggedIn:false};
  if(channel==='oxlyc:bots:desktop'&&args[1]?.kind!=='work-state'){
    const request=args[1];if(request.kind==='prepare')return{profile:'oxlyc',storage:{'group-chats':{}}};
    if(request.method==='profiles.list')return{profiles:[],bot_mode_protocol:true};
    if(request.method==='profiles.sessions'||request.method==='session.list')return{sessions:[]};return{};
  }
  return listener(...args);
});
require(${JSON.stringify(path.join(root, 'dist-electron/main.js'))});`)
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1',
  OXLYC_DISABLE_CAPABILITY_CORE: '1', OXLYC_ELECTRON_USER_DATA_DIR: settings, OXLYC_SETTINGS_DIR: settings,
  OXLYC_PROJECTS_DIR: path.join(temp, 'projects'), HERMES_HOME: path.join(temp, 'hermes'),
  OXLYC_HERMES_PYTHON: path.join(temp, 'unconfigured-python.exe') }
delete env.VITE_DEV_SERVER_URL
delete env.OXLYC_DESKTOP_DEV
const app = await _electron.launch({ executablePath: require('electron'), args: [entry], cwd: root, env })
let page
try {
  page = await app.firstWindow()
  page.setDefaultTimeout(20000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 960))
  await page.waitForURL(url => url.hash.startsWith('#/studio'), { waitUntil: 'load' })
  await page.evaluate(async () => {
    const doc = text => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] })
    const snapshot = { nodes: ['focus-a', 'linked-b', 'other-c'].map((id, i) => ({
      id, kind: 'text', title: ['选中节点', '关联节点', '其他节点'][i], categoryId: 'shots',
      position: { x: i * 450, y: 0 }, size: { width: 380, height: 250 },
      prompt: '', contentJson: doc(`节点正文 ${i + 1}`), status: 'idle',
    })), edges: [{ id: 'a-b', source: 'focus-a', target: 'linked-b', mode: 'reference' }],
    groups: [], selectedNodeIds: [] }
    const stamp = Date.now()
    await window.oxlycDesktop.projects.create({ id: 'selection-dimming', name: '节点淡化验收', payload: {
      generationCanvas: snapshot,
      generationCanvases: [{ id: 'canvas-1', name: '1-1', snapshot, createdAt: stamp, updatedAt: stamp }],
      activeGenerationCanvasId: 'canvas-1',
      workbenchDocument: { version: 1, title: '节点淡化验收', contentJson: doc('淡化验证'), updatedAt: stamp },
    } })
    localStorage.setItem('oxlyc:locale:v1', 'zh-CN')
    localStorage.setItem('oxlyc-color-scheme', 'dark')
    for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1', 'oxlyc:canvas-gesture-hint:v1']) localStorage.setItem(key, 'seen')
    location.hash = '/studio?projectId=selection-dimming'
  })
  await page.reload()
  await page.getByRole('button', { name: '画布', exact: true }).click()
  await page.locator('.generation-canvas-v2[data-viewport-ready="true"]').waitFor()
  await page.locator('.canvas-loading-overlay').waitFor({ state: 'hidden' })
  const read = () => page.evaluate(() => Object.fromEntries(['focus-a', 'linked-b', 'other-c'].map(id => {
    const node = document.querySelector(`.generation-canvas-v2-node[data-node-id="${id}"]`)
    const body = node.querySelector('[data-focus-body]')
    return [id, { selected: node.dataset.selected === 'true', dimmed: node.dataset.selectionDimmed === 'true', opacity: Number(getComputedStyle(body).opacity) }]
  })))
  // The separate title control edits its name and deliberately stops selection events.
  const select = async id => {
    const node = page.locator(`.generation-canvas-v2-node[data-node-id="${id}"]`)
    const bounds = await node.boundingBox()
    assert(bounds)
    // Keep the gesture clear of the explorer's hover expansion and editable title.
    await node.click({ position: { x: bounds.width - 40, y: bounds.height - 40 } })
    await page.waitForFunction(id => document.querySelector(`.generation-canvas-v2-node[data-node-id="${id}"]`)?.dataset.selected === 'true', id)
  }
  const stage = page.locator('.generation-canvas-v2__stage')
  const otherBody = page.locator('[data-node-id="other-c"] > [data-focus-body]')
  const focusSettings = page.locator('[data-selection-focus-settings]')
  const choose = async (choice, target = stage) => {
    await page.getByRole('button', { name: '设置', exact: true }).first().click()
    await page.locator('[data-settings-tab="general"]').click()
    await focusSettings.waitFor()
    assert.equal(await focusSettings.getByRole('radio').count(), 7)
    if (choice === 'dots') await focusSettings.getByRole('button').click()
    else await focusSettings.locator(`[data-selection-focus-mode="${choice}"]`).check()
    await target.and(page.locator(`[data-selection-focus="${choice}"]`)).waitFor()
    assert.ok(await focusSettings.locator(`[data-selection-focus-mode="${choice}"]`).isChecked())
    await page.keyboard.press('Escape')
    await focusSettings.waitFor({ state: 'hidden' })
    await page.mouse.move(5, 5)
  }
  assert.equal(await stage.getAttribute('data-selection-focus'), 'dots')
  for (const mode of ['normal', 'performance']) {
    if (mode === 'performance') await page.getByRole('button', { name: '进入性能模式', exact: true }).click()
    await select('focus-a')
    await page.waitForFunction(() => getComputedStyle(document.querySelector('[data-node-id="other-c"] > [data-focus-body]')).maskImage.includes('radial-gradient'))
    await page.screenshot({ path: path.join(output, `dots-${mode}.png`) })
    await otherBody.hover()
    assert.equal(await otherBody.evaluate(el => getComputedStyle(el).maskImage), 'none')
    assert.equal((await read())['focus-a'].selected, true)
    await page.mouse.move(5, 5)
    assert.match(await otherBody.evaluate(el => getComputedStyle(el).maskImage), /radial-gradient/)
    await choose('current')
    await select('focus-a')
    await page.waitForFunction(() => Number(getComputedStyle(document.querySelector('[data-node-id="other-c"] > [data-focus-body]')).opacity) === 0.24)
    const state = await read()
    assert.deepEqual(state['focus-a'], { selected: true, dimmed: false, opacity: 1 })
    assert.deepEqual(state['linked-b'], { selected: false, dimmed: false, opacity: 1 })
    assert.deepEqual(state['other-c'], { selected: false, dimmed: true, opacity: 0.24 })
    await page.screenshot({ path: path.join(output, `${mode}.png`) })
    const bounds = await stage.boundingBox()
    await stage.click({ position: { x: bounds.width / 2, y: 100 } })
    await page.waitForFunction(() => [...document.querySelectorAll('.generation-canvas-v2-node')].every(node => Number(getComputedStyle(node).opacity) === 1 && node.dataset.selected !== 'true'))
    assert(Object.values(await read()).every(node => !node.dimmed && node.opacity === 1))
    await choose('dots')
    console.log(`PASS ${mode}: dots, hover, saved selection, dimming, deselection, reset`)
  }
  // Changing the global setting keeps the current library open and updates it live.
  for (const [tab, view, mode] of [['data-category-id=audio', 'audio', 'mono'], ['data-canvas-view=results', 'generated', 'dots']]) {
    await page.locator(`.canvas-category-strip button[${tab}]`).click()
    const board = page.locator(`[data-canvas-orb-board="${view}"] .orb-board-viewport`)
    await board.waitFor()
    assert.equal(await board.getAttribute('data-selection-focus'), await stage.getAttribute('data-selection-focus'))
    await choose(mode, board)
    assert.equal(await board.getAttribute('data-selection-focus'), mode)
  }
  const record = await page.evaluate(() => window.oxlycDesktop.projects.readAsync('selection-dimming'))
  assert.equal(record.payload.generationCanvas.nodes.length, 3)
  assert.equal(record.payload.generationCanvas.edges.length, 1)
  assert.deepEqual(record.payload.generationCanvas.nodes.map(node => node.position), [{ x: 0, y: 0 }, { x: 450, y: 0 }, { x: 900, y: 0 }])
  assert.deepEqual(errors, [])
  console.log('PASS node positions and graph preserved; no renderer errors')
} catch (error) {
  if (page) {
    console.error((await page.locator('body').innerText()).slice(-2500))
    await page.screenshot({ path: path.join(output, 'failure.png'), timeout: 10000 }).catch(() => {})
  }
  throw error
} finally { await app.close() }
