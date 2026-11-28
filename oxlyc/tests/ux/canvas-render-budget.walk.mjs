// Production Electron, disposable projects, real pointer and wheel gestures; no model calls.
// The infinite root stays unpromoted; only bounded media receive hints during pure pans.
import { _electron as electron } from 'playwright'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import assert from 'node:assert/strict'

process.env.PW_TEST_SCREENSHOT_NO_FONTS_READY = '1'
const require = createRequire(import.meta.url)
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const shotsDir = path.join(repoRoot, 'tests/ux/shots/canvas-render-budget')
const tempRoot = mkdtempSync(path.join(os.tmpdir(), 'oxlyc-canvas-budget-'))
const userDataDir = path.join(tempRoot, 'user-data')
mkdirSync(shotsDir, { recursive: true })
const entry = path.join(tempRoot, 'main.cjs')
writeFileSync(entry, [
  "const {app,BrowserWindow,ipcMain}=require('electron');",
  'app.setAppPath(' + JSON.stringify(repoRoot) + ');',
  "app.commandLine.appendSwitch('disable-background-timer-throttling');app.commandLine.appendSwitch('disable-renderer-backgrounding');app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');",
  "BrowserWindow.prototype.show=function(){};app.on('browser-window-created',(_event,win)=>win.hide());",
  'const handle=ipcMain.handle.bind(ipcMain);',
  'ipcMain.handle=(channel,listener)=>handle(channel,async(...args)=>{',
  "if(channel==='oxlyc:dreamina:status'||channel==='oxlyc:libtv:status')return{installed:false,loggedIn:false};",
  "if(channel==='oxlyc:bots:desktop'&&args[1]?.kind!=='work-state'){",
  "const q=args[1];if(q.kind==='prepare')return{profile:'oxlyc',storage:{'group-chats':{}}};",
  "if(q.method==='profiles.list')return{profiles:[],bot_mode_protocol:true};",
  "if(q.method==='profiles.sessions'||q.method==='session.list')return{sessions:[]};return{};}",
  'return listener(...args);});',
  'require(' + JSON.stringify(path.join(repoRoot, 'dist-electron/main.js')) + ');',
].join('\n'))
const env = {
  ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1',
  OXLYC_DISABLE_CAPABILITY_CORE: '1', OXLYC_ELECTRON_USER_DATA_DIR: userDataDir,
  OXLYC_SETTINGS_DIR: userDataDir, OXLYC_PROJECTS_DIR: path.join(tempRoot, 'projects'),
  HERMES_HOME: path.join(tempRoot, 'hermes'),
  OXLYC_HERMES_PYTHON: path.join(tempRoot, 'unconfigured-python.exe'),
  OXLYC_DESKTOP_REMOTE_DEBUGGING_PORT: '0',
}
delete env.ELECTRON_RUN_AS_NODE
delete env.VITE_DEV_SERVER_URL
delete env.OXLYC_DESKTOP_DEV
const app = await electron.launch({ executablePath: require('electron'), args: [entry], cwd: repoRoot, env })
let win
const errors = []
try {
  win = await app.firstWindow()
  win.setDefaultTimeout(15000)
  win.on('pageerror', error => errors.push(error.message))
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 960))
  await win.waitForLoadState('domcontentloaded')
  const projectRecord = await win.evaluate(async () => {
    const doc = text => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] })
    const fixtureUrl = 'oxlyc-local://asset/canvas-pan-budget/assets/generated/fixture.svg'
    const snapshot = {
      nodes: [
        { id: 'text-a', kind: 'text', title: '平移与选中验收', contentJson: doc('文字节点'), status: 'idle' },
        { id: 'media-b', kind: 'image', title: '媒体节点一', result: { id: 'b', type: 'image', url: fixtureUrl, createdAt: 1 }, status: 'success' },
        { id: 'media-c', kind: 'image', title: '媒体节点二', result: { id: 'c', type: 'image', url: fixtureUrl, createdAt: 1 }, status: 'success' },
      ].map((node, i) => ({ ...node, categoryId: 'shots', prompt: '', position: { x: i * 400, y: 0 }, size: { width: 300, height: 180 } })),
      edges: [{ id: 'a-b', source: 'text-a', target: 'media-b', mode: 'reference' }],
      groups: [], selectedNodeIds: [],
    }
    const stamp = Date.now()
    const created = await window.oxlycDesktop.projects.create({ id: 'canvas-pan-budget', name: '平移渲染验收', payload: {
      generationCanvas: snapshot,
      generationCanvases: [{ id: 'canvas-1', name: '1-1', snapshot, createdAt: stamp, updatedAt: stamp }],
      activeGenerationCanvasId: 'canvas-1',
      workbenchDocument: { version: 1, title: '平移渲染验收', contentJson: doc('独立测试项目'), updatedAt: stamp },
    } })
    localStorage.setItem('oxlyc:locale:v1', 'zh-CN')
    localStorage.setItem('oxlyc-color-scheme', 'dark')
    for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1', 'oxlyc:canvas-gesture-hint:v1']) localStorage.setItem(key, 'seen')
    location.hash = '/studio?projectId=canvas-pan-budget'
    return created
  })
  const assetsDir = path.join(projectRecord.lastKnownRootPath, 'assets/generated')
  mkdirSync(assetsDir, { recursive: true })
  writeFileSync(path.join(assetsDir, 'fixture.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="180"><rect width="300" height="180" fill="#286d76"/></svg>')
  await win.reload()
  await win.getByRole('button', { name: '画布', exact: true }).click()
  await win.locator('.generation-canvas-v2[data-viewport-ready="true"]').waitFor()
  await win.locator('.canvas-loading-overlay').waitFor({ state: 'hidden' })
  await win.waitForFunction(() => [...document.querySelectorAll('[data-media-layer="true"] img')].filter(el => el.naturalWidth === 300).length === 2)

  await win.evaluate(() => {
    const stage = document.querySelector('.generation-canvas-v2__stage')
    const layer = document.querySelector('.generation-canvas-v2__canvas')
    const refs = [...document.querySelectorAll('.generation-canvas-v2-node')]
    window.__budgetRead = () => {
      const matrix = new DOMMatrixReadOnly(getComputedStyle(layer).transform)
      const nodes = [...document.querySelectorAll('.generation-canvas-v2-node')]
      return {
        x: matrix.e, y: matrix.f, zoom: matrix.a,
        moving: stage.getAttribute('data-viewport-moving'),
        panning: stage.getAttribute('data-viewport-panning'),
        rootHint: getComputedStyle(layer).willChange,
        mediaHints: nodes.filter(node => node.dataset.mediaLayer === 'true').map(node => getComputedStyle(node).willChange),
        textHint: getComputedStyle(document.querySelector('[data-node-id="text-a"]')).willChange,
        sameNodes: nodes.length === refs.length && nodes.every((node, i) => node === refs[i]),
      }
    }
    window.__budgetSamples = []
    window.__budgetObserver = new MutationObserver(() => window.__budgetSamples.push(window.__budgetRead()))
    window.__budgetObserver.observe(stage, { attributes: true, attributeFilter: ['data-viewport-moving', 'data-viewport-panning'] })
  })
  const read = () => win.evaluate(() => window.__budgetRead())
  const findBlank = () => win.evaluate(() => {
    const stage = document.querySelector('.generation-canvas-v2__stage')
    const bounds = stage.getBoundingClientRect()
    for (const ry of [0.15, 0.8, 0.55]) for (const rx of [0.65, 0.75, 0.85]) {
      const x = Math.round(bounds.x + bounds.width * rx), y = Math.round(bounds.y + bounds.height * ry)
      const hit = document.elementFromPoint(x, y)
      if (hit && stage.contains(hit) && !hit.closest('.generation-canvas-v2-node, button, input, textarea, [role="menu"], [role="toolbar"]')) return { x, y }
    }
    return null
  })
  const initial = await read()
  assert.equal(initial.mediaHints.length, 2)
  assert(!initial.rootHint.includes('transform'))
  assert(initial.mediaHints.every(hint => !hint.includes('transform')))
  const blank = await findBlank()
  assert(blank)
  await win.mouse.click(blank.x, blank.y)
  await win.waitForFunction(() => [...document.querySelectorAll('.generation-canvas-v2-node')].every(node => node.dataset.selected !== 'true'))

  const pan = async (dx, dy, thenZoom = false) => {
    const before = await read(), blank = await findBlank()
    assert(blank, 'A blank stage point is required for a real pan gesture')
    await win.mouse.move(blank.x, blank.y)
    await win.mouse.down({ button: 'middle' })
    await win.mouse.move(blank.x + dx, blank.y + dy, { steps: 16 })
    await win.waitForFunction(({ x, y }) => {
      const state = window.__budgetRead()
      return Math.abs(state.x - x) < 2 && Math.abs(state.y - y) < 2
    }, { x: before.x + dx, y: before.y + dy })
    const during = await read()
    assert.equal(during.zoom, before.zoom, 'Panning preserves zoom')
    assert.equal(during.panning, 'true')
    assert(!during.rootHint.includes('transform'), 'The infinite root never receives the transform hint')
    assert(during.mediaHints.every(hint => hint.includes('transform')), 'Bounded media receive the pure-pan hint')
    assert(!during.textHint.includes('transform'), 'Text cards stay unpromoted')
    assert(during.sameNodes, 'Panning keeps the same node DOM instances')

    if (thenZoom) {
      // Exercise the current Ctrl+wheel contract while the pan pointer remains held.
      await win.keyboard.down('Control')
      await win.mouse.wheel(0, -80)
      await win.keyboard.up('Control')
      await win.waitForFunction(zoom => window.__budgetRead().zoom !== zoom, before.zoom)
      const zoomed = await read()
      assert.equal(zoomed.panning, null, 'Pan-to-zoom drops the pure-pan hint')
      assert(zoomed.mediaHints.every(hint => !hint.includes('transform')), 'Zoom releases media transform hints')
      assert(!zoomed.rootHint.includes('transform'))
    }
    await win.mouse.up({ button: 'middle' })
    await win.waitForFunction(() => window.__budgetRead().moving === null && window.__budgetRead().panning === null)
    const settled = await read()
    assert(settled.mediaHints.every(hint => !hint.includes('transform')), 'Stopping releases media hints')
    assert(settled.sameNodes)
    return { before, during, settled }
  }
  const unselectedPan = await pan(-140, -70)
  console.log('PASS real pan: correct displacement, unchanged zoom and node DOM, bounded media hints only')

  const text = win.locator('[data-node-id="text-a"]'), bounds = await text.boundingBox()
  assert(bounds)
  await text.click({ position: { x: bounds.width - 40, y: bounds.height - 40 } })
  await win.waitForFunction(() => document.querySelector('[data-node-id="text-a"]')?.dataset.selected === 'true')
  const selectedPanToZoom = await pan(100, 50, true)
  assert.equal(await text.getAttribute('data-selected'), 'true', 'Panning and zoom keep the node selection')
  console.log('PASS selected node: real pan-to-zoom releases media hints and preserves selection')

  const samples = await win.evaluate(() => { window.__budgetObserver.disconnect(); return window.__budgetSamples })
  assert(samples.some(sample => sample.panning === 'true' && sample.mediaHints.every(hint => hint.includes('transform'))))
  assert(samples.every(sample => !sample.rootHint.includes('transform')), 'No sampled motion promotes the infinite root')
  const record = await win.evaluate(() => window.oxlycDesktop.projects.readAsync('canvas-pan-budget'))
  assert.equal(record.payload.generationCanvas.nodes.length, 3)
  assert.deepEqual(record.payload.generationCanvas.nodes.map(node => node.position), [{ x: 0, y: 0 }, { x: 400, y: 0 }, { x: 800, y: 0 }])
  assert.deepEqual(record.payload.generationCanvas.edges, [{ id: 'a-b', source: 'text-a', target: 'media-b', mode: 'reference' }])
  assert.deepEqual(errors, [])
  await win.screenshot({ path: path.join(shotsDir, '01-settled.png') })
  writeFileSync(path.join(shotsDir, 'results.json'), JSON.stringify({ unselectedPan, selectedPanToZoom, samples, errors, tempRoot }, null, 2))
  console.log('PASS graph and node positions preserved; no renderer errors')
} catch (error) {
  await win?.screenshot({ path: path.join(shotsDir, 'failure.png'), timeout: 10000 }).catch(() => {})
  throw error
} finally { await app.close() }
