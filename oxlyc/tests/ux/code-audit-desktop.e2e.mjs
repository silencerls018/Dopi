// Production Electron regression using disposable projects, settings and assets.
import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'

const require = createRequire(import.meta.url)
const root = process.cwd()
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-code-audit-'))
const userData = path.join(temp, 'user-data')
const output = path.join(root, '.artifacts/code-audit-desktop')
fs.mkdirSync(output, { recursive: true })
const entry = path.join(temp, 'main.cjs')
fs.writeFileSync(entry, [
  "const {app,BrowserWindow,ipcMain}=require('electron');",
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
const id = 'audit-persistence'
let app, page
const errors = []
async function start() {
  app = await electron.launch({ executablePath: require('electron'), args: [entry], cwd: root, env })
  const diagnostics = fs.createWriteStream(path.join(output, 'electron.log'), { flags: 'a' })
  app.process().stdout?.on('data', chunk => diagnostics.write(chunk))
  app.process().stderr?.on('data', chunk => diagnostics.write(chunk))
  app.process().once('close', () => diagnostics.end())
  page = await app.firstWindow()
  page.setDefaultTimeout(20000)
  page.on('pageerror', error => errors.push(error.message))
  await page.waitForLoadState('domcontentloaded')
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 1000))
}
async function open() {
  await page.evaluate(projectId => { location.hash = '/studio?projectId=' + projectId }, id)
  await page.reload()
  await page.getByRole('button', { name: '画布', exact: true }).click()
  await page.locator('.generation-canvas-v2[data-viewport-ready="true"]').waitFor()
  await page.locator('.canvas-loading-overlay').waitFor({ state: 'hidden' })
}
const saved = () => page.evaluate(projectId => window.oxlycDesktop.projects.read(projectId), id)
async function waitForMode(mode, count) {
  await page.waitForFunction(async ({ id, mode, count }) => {
    const canvas = (await window.oxlycDesktop.projects.read(id))?.payload?.generationCanvas
    return canvas?.nodes.length === count && canvas.nodes.find(node => node.id === 'target')?.meta?.archetype?.modeId === mode
  }, { id, mode, count })
}
try {
  await start()
  const record = await page.evaluate(async projectId => {
    localStorage.setItem('oxlyc:locale:v1', 'zh-CN')
    for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1', 'oxlyc:canvas-gesture-hint:v1']) localStorage.setItem(key, 'seen')
    return window.oxlycDesktop.projects.create({ id: projectId, name: '审计隔离验收', payload: {
      workbenchDocument: { version: 1, title: '保留文档', updatedAt: 1, contentJson: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '保留原始创作文档' }] }] } },
      generationCanvas: { nodes: [
        { id: 'source', kind: 'asset', title: '参考素材', categoryId: 'shots', prompt: '', position: { x: 100, y: 140 }, size: { width: 280, height: 210 }, status: 'success',
          result: { id: 'source-result', type: 'image', url: `oxlyc-local://asset/${projectId}/assets/generated/reference.png`, createdAt: 1 } },
        { id: 'target', kind: 'image', title: '目标图片', categoryId: 'shots', prompt: '保留提示词', position: { x: 520, y: 140 }, size: { width: 280, height: 210 }, status: 'idle',
          meta: { archetype: { id: 'nano-banana', modeId: 'edit' } } },
      ], edges: [{ id: 'audit-edge', source: 'source', target: 'target', mode: 'reference', order: 0 }], groups: [], selectedNodeIds: [] },
    } })
  }, id)
  assert.ok(path.resolve(record.lastKnownRootPath).startsWith(path.resolve(temp) + path.sep))
  const image = path.join(record.lastKnownRootPath, 'assets/generated/reference.png')
  fs.mkdirSync(path.dirname(image), { recursive: true })
  fs.writeFileSync(image, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX1cAAAAASUVORK5CYII=', 'base64'))
  const hash = () => createHash('sha256').update(fs.readFileSync(image)).digest('hex')
  const originalHash = hash()
  await open()
  // Select the visible right part when the material sidebar covers the left edge.
  const source = page.locator('[data-node-id="source"]')
  const bounds = await source.boundingBox()
  assert.ok(bounds)
  await source.click({ position: { x: bounds.width - 30, y: 30 } })
  await page.keyboard.press('Delete')
  await page.locator('[data-node-id="source"]').waitFor({ state: 'hidden' })
  await waitForMode('t2i', 1)
  // Event append is buffered separately from project snapshots; await its IPC receipt.
  await page.waitForFunction(async projectId => {
    const tail = await window.oxlycDesktop.events.read(projectId, 0)
    return tail.events.some(event => event.type === 'canvas.node.updated' && event.payload?.nodeId === 'target' && event.payload.patch?.meta?.archetype?.modeId === 't2i')
  }, id)
  await page.keyboard.press('Control+z')
  await page.locator('[data-node-id="source"]').waitFor()
  await waitForMode('edit', 2)
  await page.keyboard.press('Control+Shift+z')
  await page.locator('[data-node-id="source"]').waitFor({ state: 'hidden' })
  await waitForMode('t2i', 1)
  await page.screenshot({ path: path.join(output, 'deleted-reference.png') })
  await app.close()
  app = undefined
  await start()
  await open()
  await page.locator('[data-node-id="target"]').waitFor()
  const reopened = await saved()
  assert.equal(reopened.payload.generationCanvas.nodes.length, 1)
  assert.equal(reopened.payload.generationCanvas.nodes[0].prompt, '保留提示词')
  assert.equal(reopened.payload.generationCanvas.nodes[0].meta.archetype.modeId, 't2i')
  assert.deepEqual(reopened.payload.generationCanvas.edges, [])
  assert.ok(JSON.stringify(reopened.payload.workbenchDocument.contentJson).includes('保留原始创作文档'))
  assert.equal(hash(), originalHash, 'node deletion must preserve the source media file')
  assert.deepEqual(errors, [])
  fs.writeFileSync(path.join(output, 'results.json'), JSON.stringify({ passed: true, deletion: true, modeLog: true, undoRedo: true, restartPersistence: true, mediaPreserved: true, documentPreserved: true, errors, temp }, null, 2))
  console.log('PASS production Electron: delete reference, log mode, undo/redo, restart, preserve document and original asset')
} catch (error) {
  if (page && !page.isClosed()) await page.screenshot({ path: path.join(output, 'failure.png'), timeout: 10000 }).catch(() => {})
  fs.writeFileSync(path.join(output, 'failure.json'), JSON.stringify({ errors, temp, message: String(error) }, null, 2))
  throw error
} finally { if (app) await app.close().catch(() => {}) }
