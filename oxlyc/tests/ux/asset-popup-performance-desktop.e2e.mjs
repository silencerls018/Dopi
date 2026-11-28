// Production Electron user tasks, isolated projects/catalog; no model calls.
// pnpm build && OXLYC_POPUP_TEST_VISIBLE=1 node tests/ux/asset-popup-performance-desktop.e2e.mjs
import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import fs from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'
import { deflateSync } from 'node:zlib'
import { createHash } from 'node:crypto'

const require = createRequire(import.meta.url), root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const out = path.join(root, '.artifacts/asset-popup-lag-20261004/desktop')
await fs.mkdir(out, { recursive: true })
const sandbox = await fs.mkdtemp(path.join(out, 'run-')), userData = path.join(sandbox, 'user-data'), projects = path.join(sandbox, 'projects')
const projectRoot = path.join(projects, 'fixture'), projectId = 'asset-popup-performance-e2e'
await fs.mkdir(path.join(projectRoot, '.oxlyc'), { recursive: true }); await fs.mkdir(path.join(projectRoot, 'assets'), { recursive: true }); await fs.mkdir(userData, { recursive: true })
const { CURRENT_CATALOG_VERSION } = require(path.join(root, 'dist-electron/catalog/types.js')), now = new Date().toISOString()
await fs.writeFile(path.join(userData, 'model-catalog.json'), JSON.stringify({ version: CURRENT_CATALOG_VERSION,
  vendors: [{ key: 'popup-test', name: '弹窗验收', enabled: true, authType: 'bearer', baseUrlHint: 'http://127.0.0.1:9/v1', createdAt: now, updatedAt: now }],
  models: [{ vendorKey: 'popup-test', modelKey: 'nano-banana', labelZh: '弹窗验收模型', kind: 'image', enabled: true, createdAt: now, updatedAt: now, meta: { archetypeId: 'nano-banana' } }], mappings: [],
  apiKeysByVendor: { 'popup-test': { vendorKey: 'popup-test', apiKey: 'isolated-test-only', enc: 'plain', enabled: true, createdAt: now, updatedAt: now } },
}))

function crc32(bytes) { let crc = -1; for (const b of bytes) { crc ^= b; for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0) } return (crc ^ -1) >>> 0 }
function chunk(type, bytes) { const name = Buffer.from(type), length = Buffer.alloc(4), crc = Buffer.alloc(4); length.writeUInt32BE(bytes.length); crc.writeUInt32BE(crc32(Buffer.concat([name, bytes]))); return Buffer.concat([length, name, bytes, crc]) }
const width = 960, height = 540, pixels = Buffer.alloc((width * 4 + 1) * height)
for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) { const i = y * (width * 4 + 1) + x * 4 + 1; pixels[i] = Math.round(x / width * 220); pixels[i + 1] = Math.round(y / height * 170); pixels[i + 2] = (Math.floor(x / 48) + Math.floor(y / 48)) % 2 ? 200 : 70; pixels[i + 3] = 255 }
const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(width); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 6
const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))])
const imageHash = createHash('sha256').update(png).digest('hex'), count = 100
const localUrl = i => `oxlyc-local://asset/${projectId}/assets/image-${String(i).padStart(3, '0')}.png`
for (let i = 0; i < count; i++) await fs.writeFile(path.join(projectRoot, 'assets', `image-${String(i).padStart(3, '0')}.png`), png)
const remoteRequests = []
// Production CSP permits HTTPS images. Fulfil this reserved test host in the renderer.
const remoteOrigin = 'https://asset-popup.test', remoteOriginal = remoteOrigin + '/original.png', remoteThumb = remoteOrigin + '/thumb.png'
const assetNodes = Array.from({ length: count }, (_, i) => ({ id: `asset-${i}`, kind: 'asset', categoryId: 'props', title: `素材 ${String(i).padStart(3, '0')}`, createdAt: 1700000000000 + i,
  position: { x: 900 + i % 8 * 150, y: 170 + Math.floor(i / 8) * 100 }, size: { width: 120, height: 68 }, meta: { imageWidth: width, imageHeight: height }, status: 'success',
  result: { id: `r-${i}`, type: 'image', url: localUrl(i), createdAt: 1700000000000 + i } }))
assetNodes[99].kind = 'image' // A generated canvas candidate creates an edge; library assets populate a slot.
assetNodes.push({ id: 'remote-asset', kind: 'asset', categoryId: 'props', title: '远程候选验收', createdAt: 1700000010000, position: { x: 30000, y: 30000 }, size: { width: 120, height: 68 }, thumbnailUrl: remoteThumb,
  result: { id: 'remote-result', type: 'image', url: remoteOriginal, thumbnailUrl: remoteThumb, createdAt: 1700000010000 }, status: 'success' })
const target = { id: 'popup-target', kind: 'image', categoryId: 'shots', title: '弹窗验收节点', position: { x: 120, y: 170 }, size: { width: 400, height: 225 }, prompt: '保留这段提示词 ', history: [], status: 'idle',
  meta: { modelKey: 'nano-banana', modelAlias: 'nano-banana', modelVendor: 'popup-test', vendor: 'popup-test', imageModel: 'nano-banana', imageModelVendor: 'popup-test', archetype: { id: 'nano-banana', modeId: 'edit' } } }
const generationCanvas = { nodes: [target, ...assetNodes], edges: [{ id: 'initial-reference', source: 'asset-0', target: target.id, mode: 'reference' }], groups: [], selectedNodeIds: [], canvasZoom: 1, canvasPan: { x: 0, y: 0 } }
const record = { id: projectId, name: '素材弹窗验收', version: 2, revision: 1, createdAt: 1, updatedAt: 1, savedAt: 1, lastKnownRootPath: projectRoot,
  payload: { generationCanvas, timeline: null, workbenchDocument: null, storyboardPlan: null, storyboardPlanCommitted: false, diagnosticPadding: 'x'.repeat(10_700_000) } }
await fs.writeFile(path.join(projectRoot, '.oxlyc/project.json'), JSON.stringify(record))
await fs.writeFile(path.join(userData, 'recent-workspaces.json'), JSON.stringify([{ id: projectId, name: record.name, rootPath: projectRoot, lastOpenedAt: Date.now(), source: 'native', nativeRootPath: projects }]))
const entry = path.join(sandbox, 'main.cjs')
await fs.writeFile(entry, `const {app,BrowserWindow,ipcMain}=require('electron'),fs=require('fs'),path=require('path');
app.setAppPath(${JSON.stringify(root)});
for(const flag of ['disable-background-timer-throttling','disable-renderer-backgrounding','disable-backgrounding-occluded-windows'])app.commandLine.appendSwitch(flag);
app.commandLine.appendSwitch('disable-features','CalculateNativeWinOcclusion');
const show=BrowserWindow.prototype.show;BrowserWindow.prototype.show=function(){if(process.env.OXLYC_POPUP_TEST_VISIBLE==='1'){this.setBounds({x:0,y:0,width:1707,height:1019});show.call(this);this.focus()}else{this.setBounds({x:-12000,y:-12000,width:1707,height:1019});this.showInactive()}};BrowserWindow.prototype.maximize=function(){};
global.__previewStats={manifestReads:0,lookups:[],generations:[]};const read=fs.readFileSync;fs.readFileSync=function(file,...args){if(path.resolve(String(file))===${JSON.stringify(path.join(projectRoot, '.oxlyc/project.json'))})global.__previewStats.manifestReads++;return read.call(this,file,...args)};
const handle=ipcMain.handle.bind(ipcMain);ipcMain.handle=(channel,listener)=>handle(channel,async(...args)=>{
 if(channel==='oxlyc:dreamina:status'||channel==='oxlyc:libtv:status')return{installed:false,loggedIn:false};
 if(channel==='oxlyc:bots:desktop'&&args[1]?.kind!=='work-state'){const q=args[1];if(q.kind==='prepare')return{profile:'oxlyc',storage:{'group-chats':{}}};if(q.method==='profiles.list')return{profiles:[],bot_mode_protocol:true};if(q.method==='profiles.sessions'||q.method==='session.list')return{sessions:[]};return{}}
 const started=Date.now(),reads=global.__previewStats.manifestReads;
 if(channel==='oxlyc:preview:generate')global.__previewStats.generations.push({started,url:args[1]?.url,profile:args[1]?.profile});
 const result=await listener(...args);
 if(channel==='oxlyc:preview:lookup')global.__previewStats.lookups.push({started,ms:Date.now()-started,count:args[1]?.length,manifestReads:global.__previewStats.manifestReads-reads});return result;
});require(${JSON.stringify(path.join(root, 'dist-electron/main.js'))});`)
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1', OXLYC_DISABLE_CAPABILITY_CORE: '1', OXLYC_ELECTRON_USER_DATA_DIR: userData, OXLYC_SETTINGS_DIR: userData, OXLYC_PROJECTS_DIR: projects,
  HERMES_HOME: path.join(sandbox, 'hermes'), OXLYC_HERMES_PYTHON: path.join(sandbox, 'unconfigured-python.exe'), OXLYC_DESKTOP_REMOTE_DEBUGGING_PORT: '0', NO_PROXY: '127.0.0.1,localhost' }
delete env.VITE_DEV_SERVER_URL; delete env.OXLYC_DESKTOP_DEV; delete env.ELECTRON_RUN_AS_NODE
const app = await electron.launch({ executablePath: require('electron'), args: [entry, `--user-data-dir=${userData}`], cwd: root, env })
const checks = {}, timings = [], errors = []; let page, stderr = ''
app.process().stderr.on('data', bytes => { stderr += bytes.toString() })
const stats = () => app.evaluate(() => global.__previewStats)
const state = async () => (await page.evaluate(id => window.oxlycDesktop.projects.read(id), projectId)).payload.generationCanvas
const targetState = async () => (await state()).nodes.find(node => node.id === target.id)
async function measure(label, action) {
  await page.evaluate(() => { window.__popupFrames = []; let last = performance.now(); function frame(now) { if (!window.__popupFrames) return; window.__popupFrames.push(now - last); last = now; requestAnimationFrame(frame) } requestAnimationFrame(frame) })
  const start = Date.now(); await action()
  const frames = await page.evaluate(() => { const frames = window.__popupFrames; delete window.__popupFrames; return frames }).then(x => x.sort((a, b) => a - b))
  timings.push({ label, ms: Date.now() - start, frames: frames.length, p95: frames[Math.floor(frames.length * .95)], max: frames.at(-1), over33: frames.filter(x => x > 33.4).length })
}
async function wheels(selector) {
  const rect = await page.locator(selector).boundingBox(); await page.mouse.move(rect.x + rect.width * .6, rect.y + rect.height * .5)
  const before = await page.locator(selector).evaluate(el => el.scrollTop), started = Date.now()
  await page.evaluate(selector => {
    window.__popupWheels = []
    window.__popupWheelListener = event => { if (event.target.closest(selector)) window.__popupWheels.push(Date.now()) }
    document.addEventListener('wheel', window.__popupWheelListener, true)
  }, selector)
  for (let i = 0; i < 12; i++) { await page.mouse.wheel(0, i < 9 ? 120 : -120); await page.waitForTimeout(70) }
  const ended = Date.now(), after = await page.locator(selector).evaluate(el => el.scrollTop)
  const wheelTimes = await page.evaluate(() => { document.removeEventListener('wheel', window.__popupWheelListener, true); return window.__popupWheels })
  assert(after > before, 'Wheel must actually move the intended popup')
  assert(wheelTimes.length > 0, 'Record actual wheel delivery; automation commands can have idle gaps')
  const during = (await stats()).generations.filter(g => g.started > wheelTimes[0] + 100 && wheelTimes.some(time => g.started >= time && g.started < time + 200))
  assert.equal(during.length, 0, 'No new missing-preview generation in the interaction quiet intervals')
  return { before, after, started, ended, wheelTimes, maxWheelGap: Math.max(...wheelTimes.slice(1).map((time, i) => time - wheelTimes[i])) }
}
async function browse() { await page.locator('[contenteditable=true]').first().click({ button: 'right' }); await page.getByRole('menuitem', { name: '添加素材' }).click(); await page.getByRole('dialog', { name: '浏览全部素材', exact: true }).waitFor() }
async function warm(profiles) {
  await page.evaluate(async ({ projectId, count, profiles }) => {
    for (let i = 0; i < count; i++) for (const profile of profiles) await window.oxlycDesktop.previewCache.generate({ projectId, url: `oxlyc-local://asset/${projectId}/assets/image-${String(i).padStart(3, '0')}.png`, kind: 'image', profile })
  }, { projectId, count, profiles })
}
try {
  page = await app.firstWindow(); page.on('pageerror', e => errors.push(e.message)); page.setDefaultTimeout(15000)
  await page.route(remoteOrigin + '/**', async route => { remoteRequests.push(new URL(route.request().url()).pathname); await route.fulfill({ status: 200, contentType: 'image/png', body: png }) })
  await page.waitForLoadState('domcontentloaded'); await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1707, 1019))
  await page.evaluate(() => { for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1', 'oxlyc:canvas-gesture-hint:v1']) localStorage.setItem(key, 'seen'); localStorage.setItem('oxlyc:locale:v1', 'zh-CN'); localStorage.setItem('oxlyc.assetBrowser.tileSize', '160') })
  await page.goto(`file:///${path.join(root, 'dist/index.html').replaceAll('\\', '/')}?step=generate#/studio?projectId=${projectId}`)
  await page.waitForFunction(() => document.querySelector('.generation-canvas-v2')?.dataset.viewportReady === 'true')
  const stage = page.locator('.generation-canvas-v2__stage'), layer = page.locator('.generation-canvas-v2__canvas')
  await page.locator('.generation-canvas-v2__zoom-bar input[type=range]').evaluate(el => { const key = Object.keys(el).find(k => k.startsWith('__reactProps$')); el[key].onChange({ target: { value: '100' } }) })
  await page.waitForTimeout(250)
  const position = await layer.evaluate(el => { const m = new DOMMatrixReadOnly(el.style.transform); return { x: m.e, y: m.f } })
  for (const [shiftKey, deltaY] of [[true, position.x], [false, position.y]]) { await stage.evaluate((el, args) => { const r = el.getBoundingClientRect(); el.dispatchEvent(new WheelEvent('wheel', { clientX: r.right - 100, clientY: r.bottom - 160, bubbles: true, cancelable: true, ...args })) }, { shiftKey, deltaY }); await page.waitForTimeout(150) }
  await page.locator('[data-node-id="popup-target"]').click(); await page.locator('[contenteditable=true]').first().waitFor()
  const camera = await layer.getAttribute('style'), editor = page.locator('[contenteditable=true]').first(), promptBefore = await editor.innerHTML()
  await measure('mention-cold-open-scroll', async () => { await editor.click(); await page.keyboard.press('End'); await page.keyboard.type('@'); await page.locator('[data-mention-list]').waitFor(); await page.waitForTimeout(350); checks.mentionColdScroll = await wheels('[data-mention-scroll]') })
  checks.mentionVirtualized = await page.locator('[data-mention-item]').count() < count
  await page.screenshot({ path: path.join(out, 'mention-cold.png') }); await editor.focus(); await page.keyboard.press('Escape'); await page.keyboard.press('Control+z')
  assert.equal(await editor.innerHTML(), promptBefore, 'Cancel mention must restore the prompt')
  await measure('browser-cold-open-scroll', async () => { await browse(); await page.waitForTimeout(350); checks.browserColdScroll = await wheels('[role=dialog] [data-asset-browser-scroll]') })
  checks.browserVirtualized = await page.locator('[role=dialog] [data-asset-browser-preview]').count() < count
  await page.screenshot({ path: path.join(out, 'browser-cold.png') }); await page.keyboard.press('Escape')
  checks.cancelPreservesReferences = (await state()).edges.length === 1
  await warm(['browser', 'thumbnail'])
  await measure('mention-warm-open-scroll', async () => { await editor.click(); await page.keyboard.press('End'); await page.keyboard.type('@'); await page.locator('[data-mention-list] img').first().waitFor(); await page.waitForTimeout(150); await wheels('[data-mention-scroll]') })
  await page.screenshot({ path: path.join(out, 'mention-warm.png') })
  checks.mentionThumbnailEdges = await page.locator('[data-mention-list] img').evaluateAll(images => images.filter(i => i.complete && i.naturalWidth).map(i => Math.max(i.naturalWidth, i.naturalHeight)))
  assert(checks.mentionThumbnailEdges.every(edge => edge === 96)); await editor.focus(); await page.keyboard.press('Escape'); await page.keyboard.press('Control+z')
  await measure('browser-warm-open-scroll', async () => { await browse(); await page.locator('[role=dialog] img').first().waitFor(); await wheels('[role=dialog] [data-asset-browser-scroll]') })
  await page.screenshot({ path: path.join(out, 'browser-warm.png') }); await page.keyboard.press('Escape')
  checks.cameraPreserved = await layer.getAttribute('style') === camera
  assert(checks.cameraPreserved, 'Popup scroll must not pan or zoom the canvas')
  await editor.click(); await page.keyboard.press('End'); await page.keyboard.type('@素材'); await page.getByRole('button', { name: '素材 099', exact: true }).click()
  await page.waitForTimeout(1500); checks.mentionCreatesRealEdge = (await state()).edges.some(e => e.source === 'asset-99' && e.target === target.id)
  assert(checks.mentionCreatesRealEdge); assert((await targetState()).prompt.includes(`@[asset:${encodeURIComponent(localUrl(99))}]`), 'Mention must preserve the original asset URL')
  await browse(); const dialog = page.getByRole('dialog', { name: '浏览全部素材', exact: true })
  await dialog.getByRole('textbox').fill('素材 050'); await dialog.locator('button[title="素材 050"]').click(); await dialog.getByRole('button', { name: '确定', exact: true }).click()
  await page.waitForTimeout(1500)
  const afterBrowser = await state()
  checks.browserAddsOriginalReference = afterBrowser.edges.some(e => e.source === 'asset-50' && e.target === target.id && e.mode === 'reference') && afterBrowser.nodes.find(n => n.id === 'asset-50').result.url === localUrl(50)
  assert(checks.browserAddsOriginalReference); await page.screenshot({ path: path.join(out, 'references.png') })
  await editor.click(); await page.keyboard.press('End'); await page.keyboard.type('@远程候选'); await page.locator('[data-mention-list] img').waitFor()
  await page.waitForFunction(url => document.querySelector('[data-mention-list] img')?.currentSrc === url, remoteThumb)
  checks.remoteUsesProvidedThumbnail = !remoteRequests.includes('/original.png') && remoteRequests.includes('/thumb.png')
  assert(checks.remoteUsesProvidedThumbnail); await page.screenshot({ path: path.join(out, 'remote-thumbnail.png') }); await editor.focus(); await page.keyboard.press('Escape'); await page.keyboard.press('Control+z')
  const before = await stats(), requests = Array.from({ length: 8 }, (_, i) => ({ projectId, url: localUrl(i), kind: 'image', profile: 'thumbnail' }))
  const query = await page.evaluate(async requests => { const start = performance.now(), hits = await window.oxlycDesktop.previewCache.lookup(requests); return { ms: performance.now() - start, hits: hits.filter(Boolean).length } }, requests)
  const after = await stats(); checks.warmQuery = { ...query, manifestReads: after.manifestReads - before.manifestReads }; assert.equal(query.hits, 8); assert.equal(checks.warmQuery.manifestReads, 0)
  checks.sourceFileUnchanged = createHash('sha256').update(await fs.readFile(path.join(projectRoot, 'assets/image-000.png'))).digest('hex') === imageHash
  checks.noPageErrors = errors.length === 0; checks.noTileWarnings = !stderr.includes('tile memory limits exceeded')
  assert(checks.sourceFileUnchanged); assert(checks.noPageErrors); assert(checks.noTileWarnings)
  await fs.writeFile(path.join(out, 'result.json'), JSON.stringify({ visible: env.OXLYC_POPUP_TEST_VISIBLE === '1', checks, timings, stats: after, remoteRequests, errors }, null, 2))
  console.log(JSON.stringify({ checks, timings, errors }))
} catch (error) {
  await page?.screenshot({ path: path.join(out, 'failure.png') }).catch(() => {})
  await fs.writeFile(path.join(out, 'failure.json'), JSON.stringify({ error: String(error.stack || error), checks, timings, errors, stats: await stats().catch(() => null), state: await page?.evaluate(() => ({ url: location.href, text: document.body.innerText.slice(-1500) })).catch(() => null) }, null, 2))
  throw error
} finally { await fs.writeFile(path.join(out, 'stderr.log'), stderr); await app.close() }
