// Real production renderer, preload and task pipeline; capture before native generation.
import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
const require = createRequire(import.meta.url), root = process.cwd()
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-image-preferences-ui-')), userData = path.join(temp, 'data')
const output = path.join(root, '.artifacts/codex-image-preferences')
fs.mkdirSync(userData, { recursive: true }); fs.mkdirSync(output, { recursive: true })
const entry = path.join(temp, 'main.cjs')
fs.writeFileSync(entry, `
const {app,BrowserWindow}=require('electron');app.setAppPath(${JSON.stringify(root)});
BrowserWindow.prototype.show=function(){};app.on('browser-window-created',(_,win)=>{win.hide();win.webContents.setBackgroundThrottling(false)});
const base=${JSON.stringify(path.join(root, 'dist-electron'))};
const inv=require(base+'/ai/nativeMedia/inventory.js');
inv.mediaEntry=()=>({hostExe:'native-fixture',installDir:'.'});inv.mediaLogin=async()=>({installed:true,loggedIn:true});inv.nativeVersion=async()=>'0.164.0';
inv.nativeMediaModels=async(provider,kind)=>provider==='codex'&&kind==='image'?[{id:'default',name:'Codex',modes:['text_to_image','image_edit'],parameters:{text_to_image:[],image_edit:[]}}]:[];
global.calls=[];
const cli=require(base+'/catalog/codexCli.js'), prefs=require(base+'/catalog/codexImagePreferences.js');
cli.startCodexImageOperation=async input=>{global.calls.push({prompt:input.prompt,params:input.params,sentPrompt:cli.buildCodexImagePrompt(input.prompt,!!input.referenceImages?.length,{},prefs.codexImagePromptPreferences(input.params))});throw Error('TEST_CAPTURED_NO_GENERATION')};
require(base+'/main.js');
`)
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1', OXLYC_DISABLE_CAPABILITY_CORE: '1',
  OXLYC_ELECTRON_USER_DATA_DIR: userData, OXLYC_SETTINGS_DIR: userData, OXLYC_PROJECTS_DIR: path.join(temp, 'projects'),
  HERMES_HOME: path.join(temp, 'hermes'), OXLYC_HERMES_PYTHON: path.join(temp, 'unconfigured-python.exe') }
delete env.ELECTRON_RUN_AS_NODE; delete env.VITE_DEV_SERVER_URL; delete env.OXLYC_DESKTOP_DEV
const app = await electron.launch({ executablePath: require('electron'), args: [entry, `--user-data-dir=${userData}`], cwd: root, env })
let page
try {
  page = await app.firstWindow(); page.setDefaultTimeout(20000)
  await page.waitForLoadState('domcontentloaded')
  await page.evaluate(async () => {
    await window.oxlycDesktop.nativeMedia.setEnabled('codex', 'image', true)
    localStorage.setItem('oxlyc:locale:v1', 'zh-CN'); localStorage.setItem('oxlyc-color-scheme', 'dark')
    for (const key of ['oxlyc:splash:v1','oxlyc:journey-tour:v1','oxlyc:canvas-gesture-hint:v1']) localStorage.setItem(key, 'seen')
    const node = { id: 'preference-node', kind: 'image', categoryId: 'shots', title: 'Codex 图片', position: { x: 220, y: 200 }, size: { width: 420, height: 240 },
      prompt: '画一只坐在窗边的橘猫', references: [], history: [], status: 'idle',
      meta: { modelKey: 'codex-imagegen', vendor: 'codex-local', modelVendor: 'codex-local', archetype: { id: 'codex-imagegen', modeId: 't2i' } } }
    window.oxlycDesktop.projects.create({ id: 'codex-preferences', name: 'Codex 参数验收', version: 2, payload: { generationCanvas: { nodes: [node], edges: [], groups: [], selectedNodeIds: [node.id] } } })
    location.hash = '/studio?projectId=codex-preferences'
  })
  await page.reload()
  const node = page.locator('[data-node-id="preference-node"]')
  await node.waitFor(); await node.click()
  const panel = async () => {
    const dialog = page.getByRole('dialog', { name: '生成参数面板', exact: true })
    for (let attempt=0;attempt<3;attempt++) {
      await node.getByRole('button', { name: '生成参数', exact: true }).click()
      try { await dialog.waitFor({timeout:2500}); return dialog } catch { /* Initial catalog synchronization can remount the composer. */ }
    }
    await dialog.waitFor(); return dialog
  }
  let dialog = await panel()
  const ratio = () => dialog.getByRole('group', { name: '期望比例', exact: true })
  const resolution = () => dialog.getByRole('group', { name: '期望分辨率', exact: true })
  for (const control of [ratio(), resolution()]) assert.equal(await control.getByRole('button', { name: '原生默认', exact: true }).getAttribute('aria-pressed'), 'true')
  await ratio().getByRole('button', { name: '16:9', exact: true }).click()
  for (const name of ['1K','2K','4K']) await resolution().getByRole('button', { name, exact: true }).click()
  assert.ok((await dialog.innerText()).includes('以生成结果为准'))
  await page.screenshot({ path: path.join(output, 'selected.png') })
  await page.keyboard.press('Escape')
  await node.getByRole('button', { name: '生成素材', exact: true }).click()
  await app.evaluate(async () => { for (let i=0;i<100&&!global.calls.length;i++) await new Promise(r=>setTimeout(r,50)) })
  const call = await app.evaluate(() => global.calls[0])
  assert.equal(call.prompt, '画一只坐在窗边的橘猫')
  assert.equal(call.params.codex_prompt_aspect_ratio, '16:9'); assert.equal(call.params.codex_prompt_resolution, '4K')
  assert.match(call.sentPrompt, /期望画幅比例：16:9/); assert.match(call.sentPrompt, /期望分辨率档位：4K/)
  await page.reload(); await node.waitFor(); await node.click(); dialog = await panel()
  assert.equal(await ratio().getByRole('button', { name: '16:9', exact: true }).getAttribute('aria-pressed'), 'true')
  assert.equal(await resolution().getByRole('button', { name: '4K', exact: true }).getAttribute('aria-pressed'), 'true')
  await resolution().getByRole('button', { name: '原生默认', exact: true }).click()
  await page.keyboard.press('Escape'); await node.getByRole('button', { name: '生成素材', exact: true }).click()
  await app.evaluate(async () => { for (let i=0;i<100&&global.calls.length<2;i++) await new Promise(r=>setTimeout(r,50)) })
  const reset = await app.evaluate(() => global.calls[1])
  assert.ok(reset); assert.doesNotMatch(reset.sentPrompt, /期望分辨率档位/); assert.match(reset.sentPrompt, /期望画幅比例：16:9/)
  fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify({ passed: true, realElectron: true, realPreloadIpc: true, nativeGeneration: false, persistedAcrossReload: true, call, reset }, null, 2))
  console.log('PASS: real Codex node controls, default/1K/2K/4K selection, prompt propagation, reload persistence and reset. No native generation.')
} catch (error) {
  if (page) { await page.screenshot({ path: path.join(output, 'failure.png') }).catch(()=>{}); fs.writeFileSync(path.join(output,'failure.txt'), await page.locator('body').innerText().catch(()=>'')) }
  throw error
} finally { await app.close() }
