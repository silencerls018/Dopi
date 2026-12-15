// Production Electron with disposable assets, responsive thumbnails and a video.
// Audit --audit against the baseline build, then repeat against the changed build.
import { _electron as electron } from 'playwright'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import assert from 'node:assert/strict'

process.env.PW_TEST_SCREENSHOT_NO_FONTS_READY = '1'
const require = createRequire(import.meta.url)
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const doubleClickAudit = process.argv.includes('--double-click')
const shotsDir = path.join(repoRoot, '.artifacts/canvas-media-zoom-20261007', (doubleClickAudit ? 'double-click-' : '') + (process.argv.includes('--audit') ? 'baseline' : 'fixed'))
const tempRoot = mkdtempSync(path.join(os.tmpdir(), 'oxlyc-media-zoom-'))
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
    const fixtureUrl = 'oxlyc-local://asset/canvas-media-zoom/assets/generated/'
    const snapshot = {
      nodes: [
        { id: 'image-a', kind: 'asset', result: { id: 'a', type: 'image', url: fixtureUrl + 'fixture.png', thumbnailUrl: fixtureUrl + 'thumb.png', createdAt: 1 } },
        { id: 'image-b', kind: 'asset', result: { id: 'b', type: 'image', url: fixtureUrl + 'fixture-b.png', createdAt: 1 } },
        { id: 'video-c', kind: 'asset', result: { id: 'c', type: 'video', url: fixtureUrl + 'video.mp4', createdAt: 1 } },
      ].map((node, i) => ({ ...node, title: node.id, categoryId: 'shots', prompt: '', status: 'success', position: { x: i * 400, y: 200 }, size: { width: 300, height: 180 }, meta: { imageWidth: node.id === 'video-c' ? 640 : 3840, imageHeight: node.id === 'video-c' ? 360 : 2160, videoDuration: 2 } })).concat(Array.from({ length: 84 }, (_, i) => ({ id: 'far-' + i, kind: 'text', title: '离屏节点 ' + i, categoryId: 'shots', position: { x: 50000 + i * 400, y: 1000 }, size: { width: 300, height: 180 }, status: 'idle', contentJson: doc('离屏文本') }))),
      edges: [{ id: 'a-b', source: 'image-a', target: 'video-c', mode: 'reference' }],
      groups: [], selectedNodeIds: [],
    }
    const stamp = Date.now()
    const created = await window.oxlycDesktop.projects.create({ id: 'canvas-media-zoom', name: '媒体缩放验收', payload: {
      generationCanvas: snapshot,
      generationCanvases: [{ id: 'canvas-1', name: '1-1', snapshot, createdAt: stamp, updatedAt: stamp }],
      activeGenerationCanvasId: 'canvas-1',
      workbenchDocument: { version: 1, title: '媒体缩放验收', contentJson: doc('独立测试项目'), updatedAt: stamp },
    } })
    localStorage.setItem('oxlyc:locale:v1', 'zh-CN')
    localStorage.setItem('oxlyc-color-scheme', 'dark')
    localStorage.setItem('oxlyc.canvasGesture.scheme', 'modifier-zoom')
    for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1', 'oxlyc:canvas-gesture-hint:v1']) localStorage.setItem(key, 'seen')
    location.hash = '/studio?projectId=canvas-media-zoom'
    return created
  })
  const assetsDir = path.join(projectRecord.lastKnownRootPath, 'assets/generated')
  assert(path.resolve(assetsDir).startsWith(path.resolve(tempRoot) + path.sep), 'fixtures stay inside the disposable project')
  mkdirSync(assetsDir, { recursive: true })
  const ffmpeg = require('@ffmpeg-installer/ffmpeg').path
  for (const [name, args] of [
    ['fixture.png', ['-f', 'lavfi', '-i', 'testsrc2=size=3840x2160', '-frames:v', '1']],
    ['thumb.png', ['-f', 'lavfi', '-i', 'testsrc2=size=320x180', '-frames:v', '1']],
    ['video.mp4', ['-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=10', '-t', '2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart']],
  ]) execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', ...args, '-threads', '1', '-filter_threads', '1', path.join(assetsDir, name)], { windowsHide: true })
  const originalImage = fsRead('fixture.png')
  writeFileSync(path.join(assetsDir, 'fixture-b.png'), originalImage)
  function fsRead(name) { return require('node:fs').readFileSync(path.join(assetsDir, name)) }
  const originalHash = createHash('sha256').update(originalImage).digest('hex')
  await win.reload()
  await win.getByRole('button', { name: '画布', exact: true }).click()
  await win.locator('.generation-canvas-v2[data-viewport-ready="true"]').waitFor()
  await win.locator('.canvas-loading-overlay').waitFor({ state: 'hidden' })

  const zoomTo = async zoom => {
    await win.locator('.generation-canvas-v2__zoom-bar input[type=range]').evaluate((el, value) => {
      const key = Object.keys(el).find(key => key.startsWith('__reactProps$'))
      el[key].onChange({ target: { value: String(value * 100) } })
    }, zoom)
    await win.waitForTimeout(500)
  }
  const resetCamera = async () => {
    await win.locator('.generation-canvas-v2__stage').evaluate(el => {
      const layer = el.querySelector('.generation-canvas-v2__canvas'), matrix = new DOMMatrixReadOnly(layer.style.transform)
      const rect = el.getBoundingClientRect(), point = { clientX: rect.x + rect.width * 0.6, clientY: rect.y + 100, bubbles: true, cancelable: true }
      el.dispatchEvent(new WheelEvent('wheel', { ...point, shiftKey: true, deltaY: matrix.e }))
      el.dispatchEvent(new WheelEvent('wheel', { ...point, deltaY: matrix.f }))
    })
    await win.waitForTimeout(300)
  }
  await zoomTo(1.2)
  await resetCamera()
  await win.waitForFunction(() => ['image-a', 'image-b'].every(id => {
    const bitmap = document.querySelector('[data-node-id="' + id + '"] [data-node-preview-bitmap]')
    return bitmap?.dataset.naturalWidth === '3840' && Number(bitmap.dataset.previewWidth) >= 512
  }) && document.querySelector('[data-node-id="video-c"] video')?.readyState >= 2)
  const previewRequests = async () => {
    const values = await Promise.all(win.workers().filter(worker => worker.url().includes('canvasImageDecode')).map(worker => worker.evaluate(() => globalThis.__zoomRequests || [])))
    return values.flat()
  }
  const resetRequests = async () => {
    await Promise.all(win.workers().filter(worker => worker.url().includes('canvasImageDecode')).map(worker => worker.evaluate(() => {
      if (!globalThis.__zoomFetch) {
        globalThis.__zoomFetch = globalThis.fetch
        globalThis.fetch = (...args) => { globalThis.__zoomRequests.push(String(args[0])); return globalThis.__zoomFetch(...args) }
      }
      globalThis.__zoomRequests = []
    })))
  }
  const observe = async mode => win.evaluate(mode => {
    const mediaSurface = node => node?.querySelector('canvas[data-node-video-poster]') || node?.querySelector('canvas[data-node-preview-bitmap],video,img')
    const refs = Object.fromEntries(['image-a', 'image-b', 'video-c'].map(id => {
      const node = document.querySelector('[data-node-id="' + id + '"]')
      return [id, { node, surface: mediaSurface(node), lightweight: node?.dataset.renderMode === 'lightweight' }]
    }))
    const transitions = Object.fromEntries(Object.keys(refs).map(id => [id, []]))
    const result = { frames: 0, transitions, replaced: [], hidden: [], placeholders: [], blankPreviews: [], backingUpscales: 0, metadataReloads: 0 }
    window.__zoomResult = result
    const video = refs['video-c'].node?.querySelector('video')
    if (video) for (const type of ['loadedmetadata', 'emptied']) video.addEventListener(type, () => result.metadataReloads++)
    window.__zoomSampling = true
    const tick = () => {
      if (!window.__zoomSampling) return
      result.frames++
      for (const [id, ref] of Object.entries(refs)) {
        const node = document.querySelector('[data-node-id="' + id + '"]')
        const surface = mediaSurface(node)
        const lightweight = node?.dataset.renderMode === 'lightweight'
        const painted = surface?.tagName === 'CANVAS'
          ? surface.hasAttribute('data-node-video-poster') ? surface.dataset.posterPainted === 'true' : Boolean(surface.dataset.previewWidth)
          : surface?.tagName === 'VIDEO' ? surface.readyState >= 2 : surface?.naturalWidth > 0
        if (node && !painted && !result.blankPreviews.includes(id)) result.blankPreviews.push(id)
        // Performance mode switches React components at the overview threshold.
        // Only a painted handoff may reset the identity checked on subsequent frames.
        if (mode === 'performance' && ref.node && ref.surface && node && painted && lightweight !== ref.lightweight) {
          transitions[id].push(lightweight ? 'lightweight' : 'full')
          Object.assign(ref, { node, surface, lightweight })
        } else if ((node !== ref.node || surface !== ref.surface) && !result.replaced.includes(id)) {
          result.replaced.push(id)
        }
        if (surface && Number(getComputedStyle(surface).opacity) === 0) { if (!result.hidden.includes(id)) result.hidden.push(id) }
        if (node?.querySelector('.generation-canvas-v2-node__media-loading') && !result.placeholders.includes(id)) result.placeholders.push(id)
        if (surface?.tagName === 'CANVAS' && Number(surface.dataset.previewWidth) && surface.width > Number(surface.dataset.previewWidth)) result.backingUpscales++
      }
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  }, mode)
  const finish = async () => win.evaluate(() => { window.__zoomSampling = false; return window.__zoomResult })
  const audits = {}
  for (const mode of ['normal', 'performance']) {
    if (mode === 'performance') {
      const urls = await win.evaluate(() => window.oxlycDesktop.projects.read('canvas-media-zoom').payload.generationCanvas.nodes.filter(n => n.result).map(n => ({ projectId: 'canvas-media-zoom', url: n.result.url, kind: n.result.type })))
      for (const request of urls) await win.evaluate(request => window.oxlycDesktop.previewCache.generate(request), request)
      await zoomTo(1.2)
      await resetCamera()
      await win.getByRole('button', { name: '进入性能模式', exact: true }).click()
      await win.waitForFunction(() => {
        const cover = document.querySelector('[data-node-id="video-c"]')?.querySelector('canvas[data-node-preview-bitmap],img')
        return (cover?.dataset.previewWidth || cover?.naturalWidth > 0) && ['image-a', 'image-b'].every(id => document.querySelector('[data-node-id="' + id + '"] [data-node-preview-bitmap]')?.dataset.naturalWidth === '1024')
      })
    }
    await resetRequests()
    await observe(mode)
    await zoomTo(0.45)
    if (mode === 'normal') await win.waitForFunction(() => document.querySelector('[data-node-id="image-a"] [data-node-preview-bitmap]')?.dataset.naturalWidth === '320')
    const firstZoomOutRequests = await previewRequests()
    for (const zoom of [0.65, 1.15, 0.48, 0.75, 1.2, 0.5, 0.9]) {
      await zoomTo(zoom)
      if (mode === 'normal' && zoom > 1) await win.waitForFunction(() => document.querySelector('[data-node-id="image-a"] [data-node-preview-bitmap]')?.dataset.naturalWidth === '3840')
    }
    audits[mode] = { ...await finish(), firstZoomOutRequests, requests: await previewRequests() }
    if (doubleClickAudit) {
      await zoomTo(0.2)
      await resetCamera()
      await win.waitForFunction(() => ['image-a', 'image-b', 'video-c'].every(id => {
        const node = document.querySelector('[data-node-id="' + id + '"]')
        return node?.querySelector('canvas[data-node-preview-bitmap],video,img') && !node.querySelector('.generation-canvas-v2-node__media-loading')
      }))
      const center = await win.locator('.generation-canvas-v2__stage').boundingBox()
      await win.mouse.dblclick(center.x + center.width / 2, center.y + center.height / 2)
      await win.waitForFunction(() => new DOMMatrixReadOnly(document.querySelector('.generation-canvas-v2__canvas').style.transform).a === 2)
      await win.waitForTimeout(4500)
      const departed = await win.evaluate(() => ['image-a', 'image-b', 'video-c'].filter(id => !document.querySelector('[data-node-id="' + id + '"]')))
      assert.deepEqual(departed, ['image-a', 'image-b', 'video-c'], mode + ': zoom-in actually culls the previously warm nodes')
      await resetRequests()
      await observe()
      await win.mouse.dblclick(center.x + center.width / 2, center.y + center.height / 2)
      await win.waitForFunction(() => Math.abs(new DOMMatrixReadOnly(document.querySelector('.generation-canvas-v2__canvas').style.transform).a - 0.2) < 0.001)
      await win.waitForFunction(() => ['image-a', 'image-b', 'video-c'].every(id => {
        const node = document.querySelector('[data-node-id="' + id + '"]')
        return node?.querySelector('canvas[data-node-preview-bitmap],video,img') && !node.querySelector('.generation-canvas-v2-node__media-loading')
      }))
      audits[mode + '-double-click'] = { ...await finish(), departed, requests: await previewRequests() }
      console.log(JSON.stringify({ mode: mode + '-double-click', audit: audits[mode + '-double-click'] }))
      await win.screenshot({ path: path.join(shotsDir, mode + '-double-click.png') })
    }
    await win.screenshot({ path: path.join(shotsDir, mode + '.png') })
    console.log(JSON.stringify({ mode, audit: audits[mode] }))
  }
  const record = await win.evaluate(() => window.oxlycDesktop.projects.readAsync('canvas-media-zoom'))
  assert.equal(record.payload.generationCanvas.nodes.length, 87)
  assert.deepEqual(record.payload.generationCanvas.nodes.filter(node => node.result).map(node => node.position), [{ x: 0, y: 200 }, { x: 400, y: 200 }, { x: 800, y: 200 }])
  assert.equal(createHash('sha256').update(fsRead('fixture.png')).digest('hex'), originalHash)
  assert.deepEqual(errors, [])
  writeFileSync(path.join(shotsDir, 'results.json'), JSON.stringify({ audits, errors, tempRoot }, null, 2))
  if (!process.argv.includes('--audit')) {
    for (const [mode, result] of Object.entries(audits)) {
      if (mode.endsWith('-double-click')) {
        assert.deepEqual(result.placeholders, [], mode + ': warm media returns without loading placeholders')
        assert.deepEqual(result.blankPreviews, [], mode + ': returning thumbnails are already painted')
        assert(!result.requests.some(url => url.endsWith('/fixture-b.png')), mode + ': warm source bitmap is reused')
        continue
      }
      // With 87 nodes the zoom sequence enters and leaves overview three times.
      const expected = mode === 'performance' ? ['lightweight', 'full', 'lightweight', 'full', 'lightweight', 'full'] : []
      for (const [id, transitions] of Object.entries(result.transitions)) {
        assert.deepEqual(transitions, expected, mode + ': expected overview transitions for ' + id)
      }
      assert.deepEqual(result.replaced, [], mode + ': zoom keeps mounted media surfaces within each detail level')
      assert.deepEqual(result.blankPreviews, [], mode + ': previews remain painted across zoom and detail changes')
      assert.deepEqual(result.hidden, [], mode + ': loaded previews stay visible')
      assert.deepEqual(result.placeholders, [], mode + ': zoom does not restore loading placeholders')
      assert.equal(result.backingUpscales, 0, mode + ': backing never exceeds its decoded bitmap')
      assert.equal(result.metadataReloads, 0, mode + ': video metadata is not reloaded by zoom')
      assert(!result.firstZoomOutRequests.some(url => url.endsWith('/fixture-b.png')), mode + ': zoom-out reuses the existing larger bitmap')
    }
  }
  console.log('PASS isolated project and original assets preserved; renderer has no page errors')
} catch (error) {
  console.error(await win?.evaluate(() => ({ nodes: [...document.querySelectorAll('.generation-canvas-v2-node')].map(n => ({ id: n.dataset.nodeId, render: n.dataset.renderMode, images: n.querySelectorAll('img,canvas,video').length })).slice(0,8), transform: document.querySelector('.generation-canvas-v2__canvas')?.style.transform })).catch(() => null))
  await win?.screenshot({ path: path.join(shotsDir, 'failure.png'), timeout: 10000 }).catch(() => {})
  throw error
} finally { await app.close() }
