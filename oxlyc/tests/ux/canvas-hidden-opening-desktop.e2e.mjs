// Production Electron, real project IPC, isolated user data; no model calls.
import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'

const require = createRequire(import.meta.url)
const root = process.cwd()
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-canvas-opening-'))
const userData = path.join(temp, 'user-data')
const output = path.join(root, '.artifacts/canvas-hidden-opening-desktop')
fs.mkdirSync(userData, { recursive: true })
fs.mkdirSync(output, { recursive: true })
const entry = path.join(temp, 'main.cjs')
fs.writeFileSync(
  entry,
  `const {app,BrowserWindow,ipcMain}=require('electron');
app.setAppPath(${JSON.stringify(root)});
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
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
require(${JSON.stringify(path.join(root, 'dist-electron/main.js'))});`,
)
const env = {
  ...process.env,
  OXLYC_E2E: '1',
  OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1',
  OXLYC_DISABLE_CAPABILITY_CORE: '1',
  OXLYC_ELECTRON_USER_DATA_DIR: userData,
  OXLYC_SETTINGS_DIR: userData,
  OXLYC_PROJECTS_DIR: path.join(temp, 'projects'),
  HERMES_HOME: path.join(temp, 'hermes'),
  OXLYC_HERMES_PYTHON: path.join(temp, 'unconfigured-python.exe'),
}
delete env.VITE_DEV_SERVER_URL
delete env.OXLYC_DESKTOP_DEV
const launch = () => electron.launch({
  executablePath: require('electron'),
  args: [entry, `--user-data-dir=${userData}`],
  cwd: root,
  env,
})
let app = await launch()
try {
  let page = await app.firstWindow()
  page.setDefaultTimeout(20000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 960))
  await page.waitForURL(/index\.html/, { waitUntil: 'load' })
  await page.evaluate(() => {
    const stamp = Date.now()
    const doc = (text) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] })
    for (const [id, name] of [
      ['canvas-open-a', '画布测试甲'],
      ['canvas-open-b', '画布测试乙'],
    ]) {
      const snapshot = {
        nodes: Array.from({ length: 20 }, (_, i) => ({
          id: `${id}-${i}`,
          kind: 'text',
          title: `节点 ${i + 1}`,
          categoryId: 'shots',
          position: { x: (i % 4) * 500, y: Math.floor(i / 4) * 360 },
          size: { width: 400, height: 250 },
          prompt: '',
          contentJson: doc(`文档 ${i + 1}`),
          status: 'idle',
        })),
        edges: [],
        groups: [],
        selectedNodeIds: [],
      }
      window.oxlycDesktop.projects.create({
        id,
        name,
        payload: {
          generationCanvas: snapshot,
          generationCanvases: [
            { id: 'canvas-1', name: '1-1', snapshot, createdAt: stamp, updatedAt: stamp },
            { id: 'empty-scene', name: '1-2', snapshot: { nodes: [], edges: [], groups: [], selectedNodeIds: [] }, createdAt: stamp, updatedAt: stamp },
          ],
          activeGenerationCanvasId: 'canvas-1',
          workbenchDocument: { version: 1, title: name, contentJson: doc('画布打开测试'), updatedAt: stamp },
        },
      })
    }
    localStorage.setItem('oxlyc:locale:v1', 'zh-CN')
    localStorage.setItem('oxlyc-color-scheme', 'dark')
    for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1', 'oxlyc:canvas-gesture-hint:v1'])
      localStorage.setItem(key, 'seen')
    location.hash = '/studio?projectId=canvas-open-a'
  })
  await page.reload()
  async function assertCanvas() {
    await page.getByRole('button', { name: '画布', exact: true }).click()
    await page.waitForFunction(() => {
      const stage = document.querySelector('.generation-canvas-v2__stage')
      return (
        stage?.clientWidth > 0 &&
        document.querySelector('.generation-canvas-v2')?.dataset.viewportReady === 'true' &&
        !document.querySelector('.canvas-loading-overlay')
      )
    })
    const state = await page.evaluate(() => {
      const layer = document.querySelector('.generation-canvas-v2__canvas')
      const stage = document.querySelector('.generation-canvas-v2__stage').getBoundingClientRect()
      const nodes = [...layer.querySelectorAll('[data-node-id]')]
      return {
        zoom: new DOMMatrix(getComputedStyle(layer).transform).a,
        painted: nodes.filter((node) => {
          const r = node.getBoundingClientRect()
          return (
            r.width > 0 &&
            r.height > 0 &&
            r.right > stage.left &&
            r.left < stage.right &&
            r.bottom > stage.top &&
            r.top < stage.bottom
          )
        }).length,
        minimap: Number(document.querySelector('[data-minimap-node-count]')?.dataset.minimapNodeCount),
      }
    })
    assert.ok(state.zoom > 0)
    assert.ok(state.painted > 0)
    assert.equal(state.minimap, 20)
    return state
  }
  const first = await assertCanvas()
  await page.evaluate(async () => {
    const module = await import(document.querySelector('script[type="module"]').src)
    const store = Object.values(module).find(value => typeof value === 'function' && typeof value.getState === 'function' && value.getState().updateNode)
    store.getState().updateNode('canvas-open-a-0', { title: '切换前未防抖保存的修改' })
    if (store.getState().nodes.find(node => node.id === 'canvas-open-a-0').title !== '切换前未防抖保存的修改') throw Error('Edit did not reach the live store')
  })
  const switches = []
  for (const [id, name] of [
    ['canvas-open-b', '画布测试乙'],
    ['canvas-open-a', '画布测试甲'],
  ]) {
    await page.getByRole('button', { name: 'BOT 模式', exact: true }).click()
    await page.getByRole('button', { name: '项目库', exact: true }).click()
    await page.getByRole('button', { name, exact: true }).click()
    await page.waitForFunction((id) => location.hash.includes(id), id)
    // BOT keeps the canvas laid out but inert. Zero-size workspaces are covered by
    // canvas-hidden-opening.e2e.mjs and must still wait for a measurable stage.
    const backgroundStage = page.locator('.generation-canvas-v2[data-viewport-ready=true] .generation-canvas-v2__stage')
    await backgroundStage.waitFor({ state: 'attached' })
    assert.deepEqual(await backgroundStage.evaluate(stage => ({
      measured: stage.clientWidth > 0 && stage.clientHeight > 0,
      hidden: getComputedStyle(stage).visibility === 'hidden',
      inert: !!stage.closest('.workbench-shell__workspace[inert][aria-hidden=true]'),
    })), { measured: true, hidden: true, inert: true })
    switches.push({ id, ...(await assertCanvas()) })
    const outgoing = await page.evaluate(async () => window.oxlycDesktop.projects.readAsync('canvas-open-a'))
    assert.equal(outgoing.payload.generationCanvas.nodes.find(node => node.id === 'canvas-open-a-0')?.title, '切换前未防抖保存的修改', `pending edit must survive switch to ${id}`)
    await page.screenshot({ path: path.join(output, `${id}.png`) })
    const record = await page.evaluate(async (id) => window.oxlycDesktop.projects.readAsync(id), id)
    assert.equal(record.payload.generationCanvas.nodes.length, 20)
    assert.deepEqual(
      record.payload.generationCanvas.nodes.map((n) => n.position),
      Array.from({ length: 20 }, (_, i) => ({ x: (i % 4) * 500, y: Math.floor(i / 4) * 360 })),
    )
  }
  // A crash tail from an empty scene must not replace the active populated scene.
  await page.waitForTimeout(1000)
  await page.evaluate(async () => {
    await window.oxlycDesktop.events.append('canvas-open-a', [{
      id: `evt_empty_${crypto.randomUUID()}`, source: 'runtime', txnId: 'txn_empty_scene',
      canvasId: 'empty-scene', type: 'canvas.snapshot.restored',
      payload: { snapshot: { nodes: [], edges: [], groups: [] } },
    }])
  })
  await page.reload()
  const reload = await assertCanvas()
  await page.waitForTimeout(1000)
  await app.close()
  app = await launch()
  page = await app.firstWindow()
  page.on('pageerror', (error) => errors.push(error.message))
  await page.waitForURL(/index\.html/, { waitUntil: 'load' })
  await page.evaluate(() => { location.hash = '/studio?projectId=canvas-open-a' })
  await page.reload()
  const restart = await assertCanvas()
  const afterRestart = await page.evaluate(async () => window.oxlycDesktop.projects.readAsync('canvas-open-a'))
  assert.equal(afterRestart.payload.generationCanvas.nodes.length, 20)
  assert.equal(afterRestart.payload.generationCanvas.nodes[0].title, '切换前未防抖保存的修改')
  assert.ok(afterRestart.payload.generationCanvas.nodes.every(node => node.id.startsWith('canvas-open-a-')))
  assert.equal(afterRestart.payload.generationCanvases.find(c => c.id === 'empty-scene').snapshot.nodes.length, 0)
  assert.deepEqual(errors, [])
  console.log(
    JSON.stringify({
      realElectronLaunch: true,
      realProjectSwitchFromBot: true,
      first,
      switches,
      reload,
      restart,
      emptySceneReplayIsolated: true,
      pendingEditPreservedAcrossProjectSwitch: true,
      nodePositionsPreserved: true,
      pageErrors: errors,
    }),
  )
} finally {
  await app.close()
}
