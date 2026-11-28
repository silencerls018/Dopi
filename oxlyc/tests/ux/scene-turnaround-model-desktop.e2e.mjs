// Production Electron UI with an isolated project and catalog; generation is never submitted.
import assert from 'node:assert/strict'
import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const require = createRequire(import.meta.url)
const root = process.cwd()
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-scene-turnaround-'))
const output = path.join(root, '.artifacts/scene-turnaround-model')
fs.mkdirSync(output, { recursive: true })
const entry = path.join(temp, 'main.cjs')
fs.writeFileSync(entry, [
  "const {app,BrowserWindow,ipcMain}=require('electron');",
  'app.setAppPath(' + JSON.stringify(root) + ');',
  "global.__catalogModels=[]; global.__generationCalls=0;",
  "BrowserWindow.prototype.show=function(){};app.on('browser-window-created',(_event,win)=>{win.hide();win.webContents.setBackgroundThrottling(false)});",
  'const handle=ipcMain.handle.bind(ipcMain);ipcMain.handle=(channel,listener)=>handle(channel,async(...args)=>{',
  "if(channel==='oxlyc:model-catalog:models:list-async')return global.__catalogModels.filter(m=>!args[1]?.kind||m.kind===args[1].kind);",
  "if(channel==='oxlyc:model-catalog:vendors:list-async')return [{key:'turnaround-test',name:'本地测试目录',enabled:true,authType:'none'}];",
  "if(channel==='oxlyc:model-catalog:health-async')return {ok:true,issues:[],byKind:[],counts:{}};",
  "if(channel==='oxlyc:dreamina:status'||channel==='oxlyc:libtv:status')return{installed:false,loggedIn:false};",
  "if(channel==='oxlyc:bots:desktop'&&args[1]?.kind!=='work-state'){const q=args[1];if(q.kind==='prepare')return{profile:'oxlyc',storage:{'group-chats':{}}};if(q.method==='profiles.list')return{profiles:[],bot_mode_protocol:true};if(q.method==='profiles.sessions'||q.method==='session.list')return{sessions:[]};return{};}",
  "if(/(?:generate|submit)$/.test(channel)&&!channel.startsWith('oxlyc:preview:')){global.__generationCalls++;throw Error('Generation blocked in regression test');}",
  'return listener(...args);});require(' + JSON.stringify(path.join(root, 'dist-electron/main.js')) + ');',
].join('\n'))
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1', OXLYC_DISABLE_CAPABILITY_CORE: '1',
  OXLYC_ELECTRON_USER_DATA_DIR: path.join(temp, 'user-data'), OXLYC_SETTINGS_DIR: path.join(temp, 'settings'),
  OXLYC_PROJECTS_DIR: path.join(temp, 'projects'), HERMES_HOME: path.join(temp, 'hermes'),
  OXLYC_HERMES_PYTHON: path.join(temp, 'no-python.exe'), OXLYC_DESKTOP_REMOTE_DEBUGGING_PORT: '0' }
for (const key of ['ELECTRON_RUN_AS_NODE', 'VITE_DEV_SERVER_URL', 'OXLYC_DESKTOP_DEV']) delete env[key]
const app = await electron.launch({ executablePath: require('electron'), args: [entry], cwd: root, env })
let page
const errors = []
try {
  page = await app.firstWindow()
  page.setDefaultTimeout(20000)
  page.on('pageerror', error => errors.push(error.message))
  await page.waitForLoadState('domcontentloaded')
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1600, 1100))
  const seeded = await page.evaluate(async () => {
    localStorage.setItem('oxlyc:locale:v1', 'zh-CN')
    localStorage.setItem('oxlyc.model-favorites.v1', JSON.stringify(['favorite-image']))
    for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1', 'oxlyc:canvas-gesture-hint:v1']) localStorage.setItem(key, 'seen')
    const image = document.createElement('canvas'); image.width = 320; image.height = 200
    const ctx = image.getContext('2d'); ctx.fillStyle = '#55816b'; ctx.fillRect(0, 0, 320, 200)
    const record = await window.oxlycDesktop.projects.create({ id: 'scene-turnaround', name: '场景三视图模型验收', version: 2,
      payload: { generationCanvas: { nodes: [
        { id: 'source', kind: 'scene', categoryId: 'shots', title: '场景原图', position: { x: 100, y: 130 }, size: { width: 320, height: 200 },
          status: 'success', result: { type: 'image', url: 'oxlyc-local://asset/scene-turnaround/assets/reference.png', createdAt: 1 } },
        { id: 'legacy', kind: 'image', categoryId: 'shots', title: '场景·场景三视图', position: { x: 620, y: 130 }, size: { width: 360, height: 240 },
          prompt: '保留这段场景三视图提示词', references: [], status: 'idle',
          meta: { modelKey: 'gpt-image-2-image-to-image', modelAlias: 'gpt-image-2-image-to-image', modelLabel: 'GPT Image 2 · 图生图',
            imageModel: 'gpt-image-2-image-to-image', archetype: { id: 'gpt-image-2', modeId: 'i2i' } } },
      ], edges: [{ id: 'ref', source: 'source', target: 'legacy', mode: 'reference' }], groups: [], selectedNodeIds: [] } } })
    return { root: record.lastKnownRootPath, png: image.toDataURL('image/png').split(',')[1] }
  })
  assert(path.resolve(seeded.root).startsWith(path.resolve(temp, 'projects') + path.sep))
  fs.mkdirSync(path.join(seeded.root, 'assets'), { recursive: true })
  fs.writeFileSync(path.join(seeded.root, 'assets/reference.png'), Buffer.from(seeded.png, 'base64'))
  await page.evaluate(() => { location.hash = '/studio?projectId=scene-turnaround' })
  await page.reload()
  await page.getByRole('button', { name: '画布', exact: true }).click()
  const source = page.locator('[data-node-id="source"]')
  const legacy = page.locator('[data-node-id="legacy"]')
  await legacy.waitFor()
  await page.locator('.canvas-loading-overlay').waitFor({ state: 'hidden', timeout: 45000 })
  const modelLabel = locator => locator.locator('.node-inline-composer__model').innerText()
  async function referenceVisible(locator) {
    await locator.locator('.node-inline-composer__references img').first().waitFor()
    await page.waitForFunction(id => {
      const image = document.querySelector(`[data-node-id="${id}"] .node-inline-composer__references img`)
      return image?.complete && image.naturalWidth > 0
    }, await locator.getAttribute('data-node-id'))
  }
  const select = async locator => {
    const stage = page.locator('.generation-canvas-v2__stage').first()
    const bounds = await stage.boundingBox()
    await stage.click({ position: { x: bounds.width - 24, y: bounds.height - 150 } })
    const prompt = locator.locator('.node-inline-composer__prompt-preview')
    if (await prompt.count()) await prompt.click()
    else await locator.click()
  }
  // No catalog: both states show the same empty model choice and the same connected image.
  for (let cycle = 0; cycle < 3; cycle++) {
    await select(source)
    assert.equal(await modelLabel(legacy), '选择模型')
    await referenceVisible(legacy)
    await select(legacy)
    await legacy.locator('[contenteditable="true"]').first().waitFor()
    assert.equal(await modelLabel(legacy), '选择模型')
    await referenceVisible(legacy)
  }
  await page.screenshot({ path: path.join(output, 'no-model-selected.png') })
  await select(source)
  await page.getByRole('toolbar', { name: '图片操作' }).getByRole('button', { name: '场景三视图', exact: true }).click()
  await page.waitForFunction(() => document.querySelectorAll('[data-node-id]').length === 3)
  const emptyCreatedId = await page.evaluate(() => [...document.querySelectorAll('[data-node-id]')]
    .map(node => node.dataset.nodeId).find(id => !['source', 'legacy'].includes(id)))
  const emptyTarget = page.locator(`[data-node-id="${emptyCreatedId}"]`)
  await emptyTarget.locator('[contenteditable="true"]').first().waitFor()
  assert.equal(await modelLabel(emptyTarget), '选择模型')
  await referenceVisible(emptyTarget)
  await select(source)
  assert.equal(await modelLabel(emptyTarget), '选择模型')
  await referenceVisible(emptyTarget)
  await page.screenshot({ path: path.join(output, 'no-model-created.png') })
  // Loading an available favorite repairs legacy placeholders even while unselected.
  await app.evaluate(() => { global.__catalogModels = [
    { modelKey: 'seedream-4.5', vendorKey: 'turnaround-test', labelZh: '可用模型', kind: 'image', enabled: true },
    { modelKey: 'codex-imagegen', vendorKey: 'turnaround-test', labelZh: '收藏模型', kind: 'image', enabled: true, meta: { canonicalModelId: 'favorite-image' } },
  ] })
  await page.reload()
  await legacy.waitFor()
  await page.waitForFunction(() => document.querySelector('[data-node-id="legacy"] .node-inline-composer__model')?.textContent?.includes('收藏模型'))
  for (let cycle = 0; cycle < 3; cycle++) {
    await select(source)
    assert.equal(await modelLabel(legacy), '收藏模型')
    await referenceVisible(legacy)
    await select(legacy)
    await legacy.locator('[contenteditable="true"]').first().waitFor()
    assert.equal(await modelLabel(legacy), '收藏模型')
    await referenceVisible(legacy)
  }
  // Floating composer shares the same model and references.
  await legacy.locator('[data-node-composer-pin]').click()
  assert.equal(await modelLabel(legacy), '收藏模型')
  await referenceVisible(legacy)
  await legacy.locator('[data-node-composer-pin]').click()
  // Use the actual scene-turnaround toolbar entry.
  await select(source)
  await page.getByRole('toolbar', { name: '图片操作' }).getByRole('button', { name: '场景三视图', exact: true }).click()
  let snapshot
  for (let attempt = 0; attempt < 100; attempt++) {
    snapshot = await page.evaluate(async () => (await window.oxlycDesktop.projects.readAsync('scene-turnaround'))?.payload?.generationCanvas)
    const target = snapshot?.nodes?.find(node => !['source', 'legacy', emptyCreatedId].includes(node.id))
    if (target?.meta?.modelKey === 'codex-imagegen' && snapshot.edges.some(edge => edge.target === target.id)) break
    await page.waitForTimeout(100)
  }
  const created = snapshot.nodes.find(node => !['source', 'legacy', emptyCreatedId].includes(node.id))
  assert.equal(created.meta.modelKey, 'codex-imagegen')
  assert(snapshot.edges.some(edge => edge.source === 'source' && edge.target === created.id && edge.mode === 'reference'))
  assert.equal(created.result, undefined)
  const target = page.locator(`[data-node-id="${created.id}"]`)
  await target.scrollIntoViewIfNeeded()
  await referenceVisible(target)
  assert.equal(await modelLabel(target), '收藏模型')
  await page.screenshot({ path: path.join(output, 'favorite-created.png') })
  // Catalog/favorite changes preserve explicit model choices and saved references.
  await page.evaluate(() => localStorage.setItem('oxlyc.model-favorites.v1', '[]'))
  await app.evaluate(() => { global.__catalogModels = global.__catalogModels.slice(0, 1) })
  await page.reload()
  await source.waitFor()
  const record = await page.evaluate(async () => window.oxlycDesktop.projects.readAsync('scene-turnaround'))
  assert.equal(record.payload.generationCanvas.nodes.find(node => node.id === created.id).meta.modelKey, 'codex-imagegen')
  assert.equal(record.payload.generationCanvas.nodes.find(node => node.id === 'legacy').prompt, '保留这段场景三视图提示词')
  assert.equal(await app.evaluate(() => global.__generationCalls), 0)
  assert.deepEqual(errors, [])
  fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify({ passed: true, noModelSelectionCycles: 3, favoriteSelectionCycles: 3,
    floatingComposer: true, noModelCreation: true, actualSceneToolbar: true, persisted: true, generationCalls: 0, snapshot }, null, 2))
  console.log('PASS: real Electron scene turnaround, favorites, no-model selection parity, stable references, floating mode, persistence; no generation.')
} catch (error) {
  if (page) {
    await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {})
    fs.writeFileSync(path.join(output, 'failure.json'), JSON.stringify(await page.evaluate(() => ({
      images: [...document.querySelectorAll('.node-inline-composer__references img')].map(image => ({ src: image.src, width: image.naturalWidth, html: image.outerHTML })),
      nodes: [...document.querySelectorAll('[data-node-id]')].map(node => ({ id: node.dataset.nodeId, text: node.textContent?.slice(0, 200) })),
    })), null, 2))
  }
  throw error
} finally { await app.close() }
