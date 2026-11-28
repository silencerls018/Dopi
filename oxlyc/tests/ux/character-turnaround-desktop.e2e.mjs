// Real production UI, isolated project and preferences; no model calls.
import assert from 'node:assert/strict'
import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const require = createRequire(import.meta.url)
const root = process.cwd()
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-character-sheet-'))
const output = path.join(root, '.artifacts/character-turnaround')
fs.mkdirSync(output, { recursive: true })
const preference = fs.readFileSync(path.join(root, 'src/workbench/generationCanvas/fixation/characterTurnaroundPromptPreference.ts'), 'utf8')
const expectedPrompt = preference.match(/DEFAULT_CHARACTER_TURNAROUND_PROMPT = `([\s\S]*?)`/)[1].replace(/\r\n/g, '\n')
const legacy = fs.readFileSync(path.join(root, 'src/workbench/generationCanvas/fixation/legacyCharacterTurnaroundPrompts.ts'), 'utf8')
const savedExample = [...legacy.matchAll(/`([\s\S]*?)`/g)][1][1]
const entry = path.join(temp, 'main.cjs')
fs.writeFileSync(entry, [
  "const {app,BrowserWindow,ipcMain}=require('electron');",
  'app.setAppPath(' + JSON.stringify(root) + ');',
  "BrowserWindow.prototype.show=function(){};app.on('browser-window-created',(_event,win)=>{win.hide();win.webContents.setBackgroundThrottling(false)});",
  'const handle=ipcMain.handle.bind(ipcMain);ipcMain.handle=(channel,listener)=>handle(channel,async(...args)=>{',
  "if(channel==='oxlyc:model-catalog:models:list-async')return !args[1]?.kind||args[1].kind==='image'?[{modelKey:'lib-image-2.5-s',vendorKey:'turnaround-test',kind:'image',enabled:true,labelZh:'人物测试模型',meta:{archetypeId:'libtv-lib-image-25-pro'}}]:[];",
  "if(channel==='oxlyc:model-catalog:vendors:list-async')return [{key:'turnaround-test',name:'本地测试目录',enabled:true,authType:'none'}];",
  "if(channel==='oxlyc:model-catalog:health-async')return {ok:true,issues:[],byKind:[],counts:{}};",
  "if(channel==='oxlyc:dreamina:status'||channel==='oxlyc:libtv:status')return{installed:false,loggedIn:false};",
  "if(channel==='oxlyc:bots:desktop'&&args[1]?.kind!=='work-state'){const q=args[1];if(q.kind==='prepare')return{profile:'oxlyc',storage:{'group-chats':{}}};if(q.method==='profiles.list')return{profiles:[],bot_mode_protocol:true};if(q.method==='profiles.sessions'||q.method==='session.list')return{sessions:[]};return{};}",
  'return listener(...args);});require(' + JSON.stringify(path.join(root, 'dist-electron/main.js')) + ');',
].join('\n'))
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1', OXLYC_DISABLE_CAPABILITY_CORE: '1',
  OXLYC_ELECTRON_USER_DATA_DIR: path.join(temp, 'user-data'), OXLYC_SETTINGS_DIR: path.join(temp, 'settings'),
  OXLYC_PROJECTS_DIR: path.join(temp, 'projects'), HERMES_HOME: path.join(temp, 'hermes'),
  OXLYC_HERMES_PYTHON: path.join(temp, 'no-python.exe'), OXLYC_DESKTOP_REMOTE_DEBUGGING_PORT: '0' }
for (const key of ['ELECTRON_RUN_AS_NODE', 'VITE_DEV_SERVER_URL', 'OXLYC_DESKTOP_DEV']) delete env[key]
const app = await electron.launch({ executablePath: require('electron'), args: [entry], cwd: root, env })
let page
try {
  page = await app.firstWindow()
  page.setDefaultTimeout(20000)
  await page.waitForLoadState('domcontentloaded')
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 1000))
  const seeded = await page.evaluate(async savedExample => {
    localStorage.setItem('oxlyc:locale:v1', 'zh-CN')
    localStorage.setItem('oxlyc.creation-presets.character-turnaround-prompt.v1', savedExample)
    for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1', 'oxlyc:canvas-gesture-hint:v1']) localStorage.setItem(key, 'seen')
    const canvas = document.createElement('canvas'); canvas.width = 320; canvas.height = 200
    const ctx = canvas.getContext('2d'); ctx.fillStyle = '#687b8c'; ctx.fillRect(0, 0, 320, 200)
    const record = await window.oxlycDesktop.projects.create({ id: 'character-sheet', name: '人物三视图验收', version: 2,
      payload: { generationCanvas: { nodes: [{ id: 'reference', kind: 'image', categoryId: 'shots', title: '参考人物',
        prompt: 'Existing source prompt', position: { x: 180, y: 160 }, size: { width: 320, height: 200 },
        status: 'success', result: { id: 'source-image', type: 'image', url: 'oxlyc-local://asset/character-sheet/assets/reference.png', createdAt: 1 } }],
        edges: [], groups: [], selectedNodeIds: [] } } })
    return { root: record.lastKnownRootPath, png: canvas.toDataURL('image/png').split(',')[1] }
  }, savedExample)
  assert.ok(path.resolve(seeded.root).startsWith(path.resolve(temp, 'projects') + path.sep))
  fs.mkdirSync(path.join(seeded.root, 'assets'), { recursive: true })
  fs.writeFileSync(path.join(seeded.root, 'assets/reference.png'), Buffer.from(seeded.png, 'base64'))
  await page.evaluate(() => { location.hash = '/studio?projectId=character-sheet' })
  await page.reload()
  await page.getByRole('button', { name: '画布', exact: true }).click()
  const source = page.locator('[data-node-id="reference"]')
  await source.waitFor()
  await page.locator('.canvas-loading-overlay').waitFor({ state: 'hidden', timeout: 45000 })
  await source.locator('.generation-canvas-v2-node__preview').click()
  const toolbar = page.getByRole('toolbar', { name: '图片操作' })
  await toolbar.waitFor()
  assert.equal(await toolbar.getByRole('button').first().innerText(), '人物三视图')
  await toolbar.getByRole('button', { name: '人物三视图', exact: true }).click()
  let snapshot
  for (let attempt = 0; attempt < 100; attempt++) {
    const record = await page.evaluate(() => window.oxlycDesktop.projects.readAsync('character-sheet'))
    snapshot = record?.payload?.generationCanvas
    if (snapshot?.nodes?.some(node => node.id !== 'reference' && node.meta?.quality === 'high') && snapshot.edges?.length === 1) break
    await page.waitForTimeout(100)
  }
  fs.writeFileSync(path.join(output, 'snapshot.json'), JSON.stringify(snapshot, null, 2))
  assert.equal(snapshot?.nodes?.length, 2, 'new node is durably saved')
  const target = snapshot.nodes.find(node => node.id !== 'reference')
  assert.equal(target.prompt, expectedPrompt)
  assert.equal(target.meta.aspect_ratio, '9:16')
  assert.equal(target.meta.ratio, '9:16')
  assert.equal(target.meta.quality, 'high')
  assert.equal(target.meta.resolution, '4K')
  assert.equal(target.meta.pendingCharacterTurnaroundDefaults, undefined)
  assert.equal(target.result, undefined)
  assert.notEqual(target.status, 'running')
  assert.ok(snapshot.edges.some(edge => edge.source === 'reference' && edge.target === target.id && edge.mode === 'reference'))
  assert.equal(snapshot.nodes.find(node => node.id === 'reference').prompt, 'Existing source prompt')
  const targetNode = page.locator(`[data-node-id="${target.id}"]`)
  const previewRatio = await targetNode.locator('.generation-canvas-v2-node__preview').evaluate(el => el.clientWidth / el.clientHeight)
  assert.ok(Math.abs(previewRatio - 9 / 16) < 0.01, `portrait preview ratio: ${previewRatio}`)
  await page.screenshot({ path: path.join(output, 'created-portrait-node.png') })
  await page.reload()
  await targetNode.waitFor()
  const reopened = await page.evaluate(async () => (await window.oxlycDesktop.projects.readAsync('character-sheet')).payload.generationCanvas)
  const savedSettings = reopened.nodes.find(node => node.id === target.id).meta
  assert.deepEqual([savedSettings.aspect_ratio, savedSettings.ratio, savedSettings.quality, savedSettings.resolution], ['9:16', '9:16', 'high', '4K'])
  assert.equal(reopened.nodes.find(node => node.id === target.id).prompt, expectedPrompt)
  await targetNode.locator('[data-inline-summary]').click()
  const panel = page.getByRole('dialog').filter({ has: page.getByRole('button', { name: '4K', exact: true }) })
  for (const name of ['9:16', /^高\s*-\s*high$/i, '4K']) {
    assert.equal(await panel.getByRole('button', { name, exact: true }).getAttribute('aria-pressed'), 'true')
  }
  await panel.getByRole('button', { name: '2K', exact: true }).click()
  await page.waitForFunction(async id => {
    const record = await window.oxlycDesktop.projects.readAsync('character-sheet')
    return record.payload.generationCanvas.nodes.find(node => node.id === id)?.meta?.resolution === '2K'
  }, target.id)
  await page.reload()
  await targetNode.waitFor()
  assert.match(await targetNode.locator('[data-inline-summary]').getAttribute('title'), /2K/i)
  fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify({ passed: true, firstToolbarButton: true, migratedSavedExample: true,
    referenceEdge: true, aspectRatio: '9:16', quality: 'high', resolution: '4K', previewRatio, persistedAfterReload: true, modelCalls: 0 }, null, 2))
  console.log('PASS: character turnaround creates a reference-linked portrait with 9:16, high quality and 4K saved in model parameters after reload.')
} catch (error) {
  if (page) await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {})
  throw error
} finally { await app.close() }
