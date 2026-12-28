// Real Electron, isolated projects/settings, no model calls. Build before running.
import { _electron as electron } from 'playwright'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

process.env.PW_TEST_SCREENSHOT_NO_FONTS_READY = '1'
const require = createRequire(import.meta.url)
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const buildRoot = path.resolve(process.env.OXLYC_CATEGORY_MENU_BUILD_ROOT || root)
const temp = mkdtempSync(path.join(os.tmpdir(), 'oxlyc-category-menu-'))
const output = path.join(temp, 'evidence')
const userData = path.join(temp, 'user-data')
mkdirSync(output, { recursive: true })
const entry = path.join(temp, 'main.cjs')
writeFileSync(entry, [
  "const {app,BrowserWindow,ipcMain}=require('electron');",
  'app.setAppPath(' + JSON.stringify(root) + ');',
  "for(const flag of ['disable-background-timer-throttling','disable-renderer-backgrounding','disable-backgrounding-occluded-windows'])app.commandLine.appendSwitch(flag);",
  "BrowserWindow.prototype.show=function(){};app.on('browser-window-created',(_event,win)=>win.hide());",
  'const handle=ipcMain.handle.bind(ipcMain);ipcMain.handle=(channel,listener)=>handle(channel,async(...args)=>{',
  "if(channel==='oxlyc:dreamina:status'||channel==='oxlyc:libtv:status')return{installed:false,loggedIn:false};",
  "if(channel==='oxlyc:bots:desktop'&&args[1]?.kind!=='work-state'){const q=args[1];if(q.kind==='prepare')return{profile:'oxlyc',storage:{'group-chats':{}}};if(q.method==='profiles.list')return{profiles:[],bot_mode_protocol:true};if(q.method==='profiles.sessions'||q.method==='session.list')return{sessions:[]};return{};}",
  'return listener(...args);});require(' + JSON.stringify(path.join(buildRoot, 'dist-electron/main.js')) + ');',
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
let appLog = ''
app.process().stderr?.on('data', chunk => { appLog += chunk.toString() })
app.process().on('exit', (code, signal) => { appLog += `\nProcess exit: ${code}, signal: ${signal}\n` })
let page
const errors = []
const checks = []
try {
  page = await app.firstWindow()
  page.setDefaultTimeout(20000)
  page.on('pageerror', error => errors.push(error.message))
  await page.locator('.library-start-actions').waitFor()
  await page.evaluate(async () => {
    await window.oxlycDesktop.projects.create({ id: 'category-menu-check', name: '分组菜单验收', payload: {
      generationCanvas: { nodes: [], edges: [], groups: [], selectedNodeIds: [] },
      categories: [{ id: 'cat-6', name: '声音', icon: '', iconName: 'IconTag', defaultNodeRenderKind: 'shot-frame', order: 6, isBuiltin: false }],
      workbenchDocument: { version: 1, title: '验收', contentJson: { type: 'doc', content: [{ type: 'paragraph' }] }, updatedAt: Date.now() },
    } })
    localStorage.setItem('oxlyc:locale:v1', 'zh-CN')
    localStorage.setItem('oxlyc-color-scheme', 'dark')
    for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1']) localStorage.setItem(key, 'seen')
    location.hash = '/studio'
  })
  await page.reload()
  await page.locator('[data-project-card] .library-project-cover').click()
  await page.locator('.workbench-shell__body[aria-busy="false"]').waitFor()
  await page.getByRole('button', { name: '画布', exact: true }).click()
  const stage = page.locator('.generation-canvas-v2__stage')
  await stage.waitFor()
  await page.locator('.canvas-loading-boundary[aria-busy="false"]').waitFor()
  const menu = page.locator('.generation-canvas-v2__context-node-menu')
  const uploadInput = page.locator('.generation-canvas-v2 input.hidden[type="file"][multiple]')
  const selectCategory = async id => {
    await page.keyboard.press('Escape')
    await page.locator(`.canvas-category-item[data-category-id="${id}"]`).click()
    await page.waitForFunction(id => document.querySelector(`.canvas-category-item[data-category-id="${id}"]`)?.getAttribute('aria-pressed') === 'true', id)
  }
  const openMenu = async (edge = false) => {
    const box = await stage.boundingBox()
    const point = edge ? { x: box.x + box.width - 12, y: box.y + box.height - 12 } : { x: box.x + 180, y: box.y + 210 }
    await page.mouse.click(point.x, point.y, { button: 'right' })
    await menu.waitFor()
    const bounds = await menu.boundingBox()
    assert.ok(bounds.x >= box.x + 7 && bounds.y >= box.y + 7)
    assert.ok(bounds.x + bounds.width <= box.x + box.width - 7)
    assert.ok(bounds.y + bounds.height <= box.y + box.height - 7)
    assert.equal(await menu.getByRole('menuitem').last().evaluate(button => {
      const rect = button.getBoundingClientRect()
      return button.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))
    }), true, 'canvas controls must not cover menu actions')
    if (!edge) assert.ok(Math.abs(bounds.y - point.y) < 1, 'short menu should stay at pointer')
  }
  for (const [category, labels] of [
    ['audio', ['上传', '声音']],
    ['cast', ['上传', '图片', '画板']],
    ['scene', ['上传', '图片', '画板']],
    ['prop', ['上传', '图片', '画板']],
    ['shots', null], ['cat-6', null],
  ]) {
    await selectCategory(category)
    await openMenu(true)
    const actual = await menu.getByRole('menuitem').allTextContents()
    if (labels) assert.deepEqual(actual, labels)
    else {
      assert.deepEqual(actual, ['导入文档', '上传', '文本', '图片', '视频', '声音', '画板', '创建 C-Think AI', 'ComfyUI 工作流'])
    }
    assert.equal(await menu.locator('[data-node-kind="scene3d"], [data-node-kind="model3d"], [data-node-kind="panorama"]').count(), 0)
    const accept = await uploadInput.getAttribute('accept')
    assert.doesNotMatch(accept, /\.glb|\.gltf|model\//i)
    if (category === 'audio') { assert.ok(accept.includes('audio/*')); assert.ok(!accept.includes('image/*') && !accept.includes('video/*')) }
    else if (labels) { assert.ok(accept.includes('image/*')); assert.ok(!accept.includes('audio/*') && !accept.includes('video/*')) }
    else for (const kind of ['image', 'video', 'audio']) assert.ok(accept.includes(`${kind}/*`))
    await page.screenshot({ path: path.join(output, `${category}-dark.png`) })
    checks.push({ category, items: actual, accept })
  }

  await selectCategory('audio')
  await openMenu()
  // A right-button release must activate once, just like a left click.
  await menu.locator('[data-node-kind="audio"]').click({ button: 'right' })
  await menu.waitFor({ state: 'hidden' })
  await stage.locator('.generation-canvas-v2-node[data-kind="audio"]').waitFor()
  assert.equal(await stage.locator('.generation-canvas-v2-node').count(), 1)
  // Remove the test node and exercise the previously incorrect empty-state CTA.
  await page.keyboard.press('Delete')
  await page.getByRole('button', { name: '新建一个声音节点', exact: true }).click()
  await stage.locator('.generation-canvas-v2-node[data-kind="audio"]').waitFor()
  assert.equal(await stage.locator('.generation-canvas-v2-node').count(), 1)

  // Supply a disallowed file through the chooser API, bypassing accept filtering.
  await openMenu(true)
  const chooserPromise = page.waitForEvent('filechooser')
  await menu.getByRole('menuitem', { name: '上传', exact: true }).click()
  const chooser = await chooserPromise
  await chooser.setFiles({ name: 'rejected.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jB7kAAAAASUVORK5CYII=', 'base64') })
  await page.getByText('声音分组只接收音频，其他类型已忽略', { exact: true }).waitFor()
  assert.equal(await stage.locator('.generation-canvas-v2-node').count(), 1)
  const assets = await page.evaluate(() => window.oxlycDesktop.assets.list({ projectId: 'category-menu-check', limit: 30 }))
  assert.equal(assets.items.length, 0)
  checks.push('audio creation, empty-state CTA and rejected upload without asset writes')

  await selectCategory('cast')
  await page.evaluate(() => {
    const root = document.documentElement
    root.dataset.theme = 'light'; root.dataset.oxlycColorScheme = 'light'
    root.setAttribute('data-mantine-color-scheme', 'light'); root.style.colorScheme = 'light'
  })
  await openMenu()
  await menu.locator('[data-node-kind="image"]').hover()
  await page.screenshot({ path: path.join(output, 'cast-light-hover.png') })
  await menu.getByRole('menuitem').first().focus()
  await page.keyboard.press('ArrowDown')
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-node-kind')), 'image')
  await page.keyboard.press('Enter')
  await stage.locator('.generation-canvas-v2-node[data-kind="image"]').waitFor()
  checks.push('light theme hover and keyboard creation')

  await selectCategory('cat-6')
  await openMenu(true)
  await menu.locator('[data-node-kind="text"]').click()
  await stage.locator('.generation-canvas-v2-node[data-kind="text"]').waitFor()
  checks.push('custom group named 声音 can create text')

  await selectCategory('prop')
  const beforePan = await stage.locator('.generation-canvas-v2__canvas').getAttribute('style')
  const box = await stage.boundingBox()
  await page.mouse.move(box.x + 180, box.y + 210)
  await page.mouse.down({ button: 'right' })
  await page.mouse.move(box.x + 260, box.y + 250, { steps: 8 })
  await page.mouse.up({ button: 'right' })
  assert.equal(await menu.count(), 0)
  assert.notEqual(await stage.locator('.generation-canvas-v2__canvas').getAttribute('style'), beforePan)
  checks.push('right drag pans without opening menu')

  const browserWindow = await app.browserWindow(page)
  await browserWindow.evaluate(win => { win.unmaximize(); win.setMinimumSize(800, 600); win.setContentSize(980, 680) })
  await page.waitForFunction(() => innerWidth <= 980)
  await openMenu(true)
  await page.screenshot({ path: path.join(output, 'compact-edge-menu.png') })

  // Open an image's full-screen editor with a real source image and a legacy 3D node.
  await page.keyboard.press('Escape')
  await browserWindow.evaluate(win => win.setContentSize(1440, 960))
  const brushProject = await page.evaluate(async () => {
    const canvas = document.createElement('canvas'); canvas.width = 640; canvas.height = 400
    const ctx = canvas.getContext('2d'); ctx.fillStyle = '#d9e6e9'; ctx.fillRect(0, 0, 640, 400)
    ctx.fillStyle = '#9ab8be'; ctx.fillRect(50, 80, 200, 240)
    const url = 'oxlyc-local://asset/brush-default-check/assets/imported/source.png'
    const snapshot = { nodes: [
      { id: 'paint-image', kind: 'image', title: '画笔默认验收', categoryId: 'shots', position: { x: 100, y: 140 }, size: { width: 320, height: 240 }, status: 'success',
        meta: { imageWidth: 640, imageHeight: 400 }, result: { id: 'source-image', type: 'image', url, createdAt: 1 } },
      { id: 'legacy-scene', kind: 'scene3d', title: '旧场景保留验收', categoryId: 'shots', position: { x: 540, y: 140 }, size: { width: 320, height: 240 }, status: 'success',
        meta: { scene3dState: { version: 1, objects: [{ id: 'kept' }] }, stagingAutoCapture: { targetNodeId: 'paint-image' } },
        result: { id: 'old-preview', type: 'image', url, createdAt: 1 } },
      { id: 'legacy-photo', kind: 'panorama', title: '旧图片', categoryId: 'shots', position: { x: 100, y: 460 },
        size: { width: 320, height: 180 }, status: 'success', meta: { yaw: 32 }, result: { id: 'p1', type: 'image', url, createdAt: 2 } },
      { id: 'legacy-file', kind: 'model3d', title: '旧文件', categoryId: 'shots', position: { x: 540, y: 460 },
        size: { width: 320, height: 180 }, status: 'success', result: { id: 'm1', type: 'model3d', url: url.replace('source.png', 'prior.glb'), createdAt: 2 } },
    ], edges: [], groups: [], selectedNodeIds: [] }
    const project = await window.oxlycDesktop.projects.create({ id: 'brush-default-check', name: '画笔与旧场景验收', payload: {
      generationCanvas: snapshot, generationCanvases: [{ id: 'canvas-1', name: '1-1', snapshot, createdAt: 1, updatedAt: 1 }], activeGenerationCanvasId: 'canvas-1',
    } })
    location.hash = '/studio?projectId=brush-default-check'
    return { project, png: canvas.toDataURL('image/png').split(',')[1] }
  })
  const fixtureDir = path.join(brushProject.project.lastKnownRootPath, 'assets/imported')
  assert.ok(path.resolve(fixtureDir).startsWith(path.resolve(temp) + path.sep))
  mkdirSync(fixtureDir, { recursive: true })
  writeFileSync(path.join(fixtureDir, 'source.png'), Buffer.from(brushProject.png, 'base64'))
  const oldBytes = Buffer.from('glTF\x02\0\0\0legacy-file-fixture', 'binary')
  writeFileSync(path.join(fixtureDir, 'prior.glb'), oldBytes)
  await page.reload()
  await page.getByRole('button', { name: '画布', exact: true }).click()
  await page.locator('.canvas-loading-boundary[aria-busy="false"]').waitFor()
  const legacy = page.locator('[data-node-id="legacy-scene"]')
  await legacy.locator('[data-scene3d-unavailable="true"]').waitFor()
  assert.equal(await legacy.locator('[data-scene3d-unavailable] img').count(), 1)
  await page.waitForFunction(() => document.querySelector('[data-scene3d-unavailable] img')?.naturalWidth > 0)
  // Ordinary image previews may use a 2D bitmap canvas or a native image.
  await page.waitForFunction(() => {
    const photo = document.querySelector('[data-node-id="legacy-photo"]')
    return Number(photo?.querySelector('canvas[data-node-preview-bitmap]')?.dataset.naturalWidth) > 0 ||
      photo?.querySelector('img')?.naturalWidth > 0
  })
  const oldPhoto = page.locator('[data-node-id="legacy-photo"]')
  assert.equal(await oldPhoto.locator('.generation-canvas-v2-node__composer-card, .psv-container, [data-panorama-capture-frame]').count(), 0)
  const oldFile = page.locator('[data-node-id="legacy-file"]')
  await oldFile.waitFor()
  assert.equal(await oldFile.locator('.generation-canvas-v2-node__composer-card, canvas').count(), 0)
  // Exercise the real download IPC and file write. Only the native destination picker is replaced.
  const destination = path.join(output, 'recovered.glb')
  await app.evaluate(({ dialog }, filePath) => {
    const show = dialog.showSaveDialog
    dialog.showSaveDialog = async (...args) => {
      dialog.showSaveDialog = show
      if (!args.at(-1).defaultPath.endsWith('.glb')) throw new Error('Missing legacy file extension')
      return { canceled: false, filePath }
    }
  }, destination)
  await oldFile.click()
  await page.getByRole('button', { name: '下载', exact: true }).click()
  const deadline = Date.now() + 5000
  while (statSync(destination, { throwIfNoEntry: false })?.size !== oldBytes.length) {
    if (Date.now() > deadline) throw new Error('Legacy file was not saved')
    await delay(50)
  }
  assert.deepEqual(readFileSync(destination), oldBytes)
  checks.push('legacy file downloaded intact')
  // Leave room above the image for its floating toolbar below the category navigation.
  await page.mouse.move(1250, 650); await page.mouse.down({ button: 'right' })
  await page.mouse.move(1250, 780, { steps: 8 }); await page.mouse.up({ button: 'right' })
  await page.locator('[data-node-id="paint-image"]').click()
  await page.locator('.node-image-toolbar').getByRole('button', { name: '画板', exact: true }).click()
  const modal = page.locator('[data-oxlyc-whiteboard-modal="true"]')
  await modal.getByText('原图', { exact: true }).first().waitFor()
  assert.equal(await modal.getByRole('button', { name: '画笔', exact: true }).getAttribute('aria-pressed'), 'true')
  const drawing = modal.getByLabel('绘图操作层', { exact: true })
  const drawingBox = await drawing.boundingBox()
  const start = { x: drawingBox.x + drawingBox.width * .4, y: drawingBox.y + drawingBox.height * .45 }
  await page.mouse.move(start.x, start.y); await page.mouse.down()
  await page.mouse.move(start.x + 100, start.y + 50, { steps: 12 }); await page.mouse.up()
  await page.screenshot({ path: path.join(output, 'image-default-brush-stroke.png') })
  await modal.getByRole('button', { name: '完成', exact: false }).click()
  await modal.waitFor({ state: 'hidden' })
  let saved
  for (let attempt = 0; attempt < 80; attempt++) {
    saved = await page.evaluate(async () => {
      const project = await window.oxlycDesktop.projects.readAsync('brush-default-check')
      return project.payload.generationCanvas.nodes
    })
    if (saved.find(node => node.id === 'paint-image')?.meta?.whiteboardState?.strokes?.length === 1) break
    await page.waitForTimeout(100)
  }
  const state = saved.find(node => node.id === 'paint-image').meta.whiteboardState
  assert.equal(state.strokes[0].tool, 'brush')
  assert.equal(state.canvasAssets.length, 1)
  assert.equal(saved.length, 4, 'loading a project must preserve all legacy nodes without creating new ones')
  const photo = saved.find(node => node.id === 'legacy-photo')
  assert.equal(photo.kind, 'panorama')
  assert.equal(photo.meta.yaw, 32)
  assert.equal(photo.result.url, 'oxlyc-local://asset/brush-default-check/assets/imported/source.png')
  const file = saved.find(node => node.id === 'legacy-file')
  assert.equal(file.kind, 'model3d')
  assert.equal(file.result.type, 'model3d')
  assert.equal(file.result.url, 'oxlyc-local://asset/brush-default-check/assets/imported/prior.glb')
  assert.deepEqual(saved.find(node => node.id === 'legacy-scene').meta.scene3dState, { version: 1, objects: [{ id: 'kept' }] })
  await page.locator('[data-node-id="paint-image"]').click()
  await page.locator('.node-image-toolbar').getByRole('button', { name: '画板', exact: true }).click()
  await modal.waitFor()
  assert.equal(await modal.getByRole('button', { name: '画笔', exact: true }).getAttribute('aria-pressed'), 'true')
  checks.push('image editor defaults to brush, saves a real stroke, reopens correctly, and preserves legacy scene, panorama and model nodes')
  assert.deepEqual(errors, [])
  writeFileSync(path.join(output, 'results.json'), JSON.stringify({ passed: true, checks, errors }, null, 2))
  console.log(JSON.stringify({ passed: true, output, checks: checks.length }))
} catch (error) {
  await page?.screenshot({ path: path.join(output, 'failure.png'), timeout: 10000 }).catch(() => {})
  console.error('Desktop evidence:', output)
  throw error
} finally {
  writeFileSync(path.join(output, 'electron.log'), appLog)
  await app.close()
}
