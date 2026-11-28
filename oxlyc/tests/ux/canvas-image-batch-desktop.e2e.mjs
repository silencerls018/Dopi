// Production Electron with isolated project/settings; existing four-image receipts, no paid calls.
import assert from 'node:assert/strict'
import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const require = createRequire(import.meta.url), root = process.cwd()
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-image-batch-'))
const output = path.join(root, '.artifacts/canvas-image-batch-desktop')
fs.mkdirSync(output, { recursive: true })
const entry = path.join(temp, 'main.cjs'), userData = path.join(temp, 'user-data')
fs.writeFileSync(entry, [
  "const {app,BrowserWindow,ipcMain}=require('electron');",
  'app.setAppPath(' + JSON.stringify(root) + ');',
  "BrowserWindow.prototype.show=function(){};app.on('browser-window-created',(_event,win)=>win.hide());",
  "app.commandLine.appendSwitch('disable-background-timer-throttling');app.commandLine.appendSwitch('disable-renderer-backgrounding');",
  'const handle=ipcMain.handle.bind(ipcMain);ipcMain.handle=(channel,listener)=>handle(channel,async(...args)=>{',
  "if(channel==='oxlyc:tasks:run')throw new Error('Paid calls forbidden in image layout test');",
  "if(channel==='oxlyc:dreamina:status'||channel==='oxlyc:libtv:status')return{installed:false,loggedIn:false};",
  "if(channel==='oxlyc:bots:desktop'&&args[1]?.kind!=='work-state'){const q=args[1];if(q.kind==='prepare')return{profile:'oxlyc',storage:{'group-chats':{}}};if(q.method==='profiles.list')return{profiles:[],bot_mode_protocol:true};if(q.method==='profiles.sessions'||q.method==='session.list')return{sessions:[]};return{};}",
  'return listener(...args);});require(' + JSON.stringify(path.join(root, 'dist-electron/main.js')) + ');',
].join('\n'))
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1', OXLYC_DISABLE_CAPABILITY_CORE: '1',
  OXLYC_ELECTRON_USER_DATA_DIR: userData, OXLYC_SETTINGS_DIR: userData, OXLYC_PROJECTS_DIR: path.join(temp, 'projects'),
  HERMES_HOME: path.join(temp, 'hermes'), OXLYC_HERMES_PYTHON: path.join(temp, 'no-python.exe'), OXLYC_DESKTOP_REMOTE_DEBUGGING_PORT: '0' }
delete env.ELECTRON_RUN_AS_NODE; delete env.VITE_DEV_SERVER_URL; delete env.OXLYC_DESKTOP_DEV
const app = await electron.launch({ executablePath: require('electron'), args: [entry], cwd: root, env })
let page
const dimensions = [[1600, 900], [900, 1600], [1000, 1000], [2400, 900]]
try {
  page = await app.firstWindow(); page.setDefaultTimeout(25000)
  await page.waitForLoadState('domcontentloaded')
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1500, 1100))
  const projectRoot = await page.evaluate(async () => {
    localStorage.setItem('oxlyc:locale:v1', 'zh-CN'); localStorage.setItem('oxlyc-color-scheme', 'dark')
    for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1', 'oxlyc:canvas-gesture-hint:v1']) localStorage.setItem(key, 'seen')
    const nodes = ['scene', 'cast', 'prop'].map(categoryId => {
      const history = [0, 1, 2, 3].map(i => ({ id: `${categoryId}-${i}`, type: 'image', createdAt: 100,
        url: `oxlyc-local://asset/image-batch-test/assets/image-${i}.svg` }))
      return { id: categoryId, kind: 'image', categoryId, title: `${categoryId} 自适应图片`,
        position: { x: 150, y: 200 }, size: { width: 340, height: 280 }, status: 'success',
        meta: { ratio: '16:9' }, result: history[0], history }
    })
    const record = await window.oxlycDesktop.projects.create({ id: 'image-batch-test', name: '多图与比例隔离验收', version: 2,
      payload: { generationCanvas: { nodes, edges: [], groups: [], selectedNodeIds: [] } } })
    return record.lastKnownRootPath
  })
  fs.mkdirSync(path.join(projectRoot, 'assets'), { recursive: true })
  dimensions.forEach(([width, height], i) => fs.writeFileSync(path.join(projectRoot, `assets/image-${i}.svg`),
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="${['#163d63', '#682d53', '#3e6045', '#704d25'][i]}"/><circle cx="${width / 2}" cy="${height / 2}" r="${Math.min(width, height) / 4}" fill="#b8daca"/><text x="40" y="90" fill="white" font-size="60">${width} × ${height}</text></svg>`))
  await page.evaluate(() => { location.hash = '/studio?projectId=image-batch-test' }); await page.reload()
  await page.locator('.generation-canvas-v2__stage').waitFor()
  await page.locator('.canvas-loading-boundary[aria-busy="false"]').waitFor()
  await page.waitForTimeout(1200)
  for (const category of ['scene', 'cast', 'prop']) {
    await page.locator(`.canvas-category-item[data-category-id="${category}"]`).click()
    await page.waitForFunction(id => document.querySelector(`.canvas-category-item[data-category-id="${id}"]`)?.getAttribute('aria-pressed') === 'true', category)
    await page.locator(`[data-node-id="${category}"]`).waitFor()
    const nodes = page.locator('.generation-canvas-v2-node[data-kind="image"]')
    await page.waitForFunction(() => document.querySelectorAll('.generation-canvas-v2-node[data-kind="image"]').length === 4)
    await page.waitForFunction(() => [...document.querySelectorAll('.generation-canvas-v2-node[data-kind="image"]')].every(n => n.querySelector('canvas[data-natural-width], img')))
    // Metadata eventually reshapes each card. No fixed square box or footer consumes image height.
    await page.waitForFunction(expected => {
      const nodes = [...document.querySelectorAll('.generation-canvas-v2-node[data-kind="image"]')]
      return nodes.length === 4 && nodes.every((n, i) => {
        const r = n.getBoundingClientRect()
        return Math.abs(r.width / r.height - expected[i][0] / expected[i][1]) < .01
      })
    }, dimensions)
    const geometry = await nodes.evaluateAll(nodes => nodes.map(n => {
      const card = n.getBoundingClientRect(), image = n.querySelector('canvas, img')?.getBoundingClientRect()
      return { x: card.x, y: card.y, width: card.width, height: card.height, imageWidth: image?.width, imageHeight: image?.height }
    }))
    for (const box of geometry) {
      assert.ok(Math.abs(box.width - box.imageWidth) < 2)
      assert.ok(Math.abs(box.height - box.imageHeight) < 2)
    }
    for (let a = 0; a < geometry.length; a++) for (let b = a + 1; b < geometry.length; b++) {
      const p = geometry[a], q = geometry[b]
      assert.ok(p.x + p.width <= q.x + 1 || q.x + q.width <= p.x + 1 || p.y + p.height <= q.y + 1 || q.y + q.height <= p.y + 1, 'mixed aspect images must not overlap')
    }
    const original = page.locator(`[data-node-id="${category}"]`)
    assert.equal(await original.locator('span[title]').filter({ hasText: `${category} 自适应图片` }).count(), 1, 'only the outside title remains')
    assert.equal(await nodes.getByText(/变体/).count(), 0, 'no legacy image footer')
    await original.locator('[data-canvas-node-title] span[title]').click()
    const input = original.locator('input').first()
    await input.fill(`${category} 已保留改名`); await input.press('Enter')
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: '适应视图', exact: true }).click()
    await page.waitForTimeout(250)
    await page.screenshot({ path: path.join(output, `${category}.png`) })
  }
  // Wait for the actual persisted snapshot, then reload and verify idempotence.
  const savedFile = path.join(projectRoot, '.oxlyc/project.json')
  await page.waitForTimeout(1200)
  const saved = JSON.parse(fs.readFileSync(savedFile, 'utf8'))
  assert.equal(saved.payload.generationCanvas.nodes.length, 12)
  assert.equal(saved.payload.generationCanvas.nodes.filter(n => n.title.endsWith('已保留改名')).length, 3)
  await page.reload()
  await page.locator('.generation-canvas-v2__stage').waitFor()
  await page.locator('.canvas-loading-boundary[aria-busy="false"]').waitFor()
  for (const category of ['scene', 'cast', 'prop']) {
    await page.locator(`.canvas-category-item[data-category-id="${category}"]`).click()
    await page.waitForFunction(() => document.querySelectorAll('.generation-canvas-v2-node[data-kind="image"]').length === 4)
  }
  console.log(JSON.stringify({ passed: true, output, checks: ['3 categories auto-expand', '4 image aspect ratios', 'image fills card', 'mixed aspect images do not overlap', 'no duplicate title or image footer', 'editable titles', '12 nodes persist without duplication'], paidCalls: 0 }))
} catch (error) {
  await page?.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {})
  if (page) console.error((await page.locator('body').innerText()).slice(-2000))
  throw error
} finally { await app.close() }
