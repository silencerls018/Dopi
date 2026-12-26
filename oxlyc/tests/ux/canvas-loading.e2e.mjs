import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-loading.fixture.tsx', 'canvas-loading-integration', async (page, { base, output }) => {
  await page.setViewportSize({ width: 1440, height: 960 })
  const held = []
  await page.route('**/image/**', route => { held.push(route) })
  await page.goto(base)
  await page.waitForFunction(() => !!window.loadingTest)
  await page.waitForFunction(() => document.querySelector('.canvas-loading-detail')?.textContent === '读取项目')
  const readingLayout = await page.evaluate(() => {
    const overlay = document.querySelector('.canvas-loading-overlay')
    window.firstLoadingBar = document.querySelector('.canvas-loading-bar')
    const { x, y, width, height } = overlay.getBoundingClientRect()
    return { x, y, width, height, position: getComputedStyle(overlay).position, global: !!document.querySelector('.canvas-project-opening') }
  })
  assert.deepEqual(readingLayout, { x: 220, y: 48, width: 1220, height: 912, position: 'absolute', global: false })
  assert.equal(await page.locator('[data-fixture-toolbar]').isVisible(), true)
  assert.equal(await page.locator('[data-fixture-sidebar]').isVisible(), true)
  await page.waitForFunction(() => document.querySelector('.generation-canvas-v2')?.dataset.viewportReady === 'true')
  await page.waitForFunction(() => document.querySelector('.canvas-loading-detail')?.textContent.includes('首屏预览'))
  assert.equal(await page.evaluate(() => document.querySelector('.canvas-loading-bar') === window.firstLoadingBar), true, 'hydration keeps the same progress animation mounted')
  assert.deepEqual(await page.locator('.canvas-loading-overlay').boundingBox(), { x: 220, y: 48, width: 1220, height: 912 }, 'preview loading stays in the same canvas area')
  await page.waitForTimeout(900)
  assert.ok(held.length >= 2, 'real visible node images must be loading behind the screen')
  assert.equal(await page.locator('.canvas-loading-underlay').evaluate(el => el.inert), true)
  assert.equal(await page.locator('.canvas-loading-underlay').evaluate(el => getComputedStyle(el).opacity), '0')
  // Real pointer drags must neither select the loading copy nor reach the canvas.
  const viewportBefore = await page.evaluate(() => window.loadingTest.canvas.getState().canvasOffset)
  const title = await page.locator('.canvas-loading-content h2').boundingBox()
  const detail = await page.locator('.canvas-loading-detail').boundingBox()
  await page.evaluate(() => { window.loadingDrags = 0; document.addEventListener('dragstart', () => window.loadingDrags++) })
  await page.mouse.move(title.x + 2, title.y + 8)
  await page.mouse.down()
  await page.mouse.move(detail.x + detail.width - 10, detail.y + 10, { steps: 16 })
  await page.mouse.up()
  assert.equal(await page.evaluate(() => window.getSelection()?.toString()), '', 'Loading text is not selectable by dragging')
  await page.locator('.canvas-loading-content h2').dblclick()
  assert.equal(await page.evaluate(() => window.getSelection()?.toString()), '', 'Double-click cannot select loading copy')
  assert.equal(await page.evaluate(() => window.loadingDrags), 0)
  assert.deepEqual(await page.evaluate(() => window.loadingTest.canvas.getState().canvasOffset), viewportBefore)
  await page.evaluate(() => window.loadingTest.canvas.getState().selectNode('n0'))
  await page.keyboard.press('Delete')
  assert.equal(await page.evaluate(() => window.loadingTest.canvas.getState().nodes.length), 3, 'loading must also block window-level edit shortcuts')
  await page.evaluate(() => window.loadingTest.canvas.getState().selectNode(''))
  assert.ok(Number(await page.getByRole('progressbar').getAttribute('aria-valuenow')) < 100)
  assert.equal(await page.locator('.canvas-loading-bar canvas').getAttribute('data-backend'), 'webgl2')
  await page.screenshot({ path: path.join(output, 'loading.png') })
  const first = held.shift()
  await first.continue()
  await page.waitForFunction(() => document.querySelector('.canvas-loading-detail')?.textContent.startsWith('已准备 1 / 2'))
  assert.equal(await page.locator('.canvas-loading-underlay').evaluate(el => el.inert), true)
  await Promise.all(held.splice(0).map(route => route.continue()))
  await page.unroute('**/image/**')
  await page.waitForFunction(() => !document.querySelector('.canvas-loading-overlay'))
  assert.equal(await page.locator('.canvas-loading-underlay').evaluate(el => el.inert), false)
  const stage = page.locator('.generation-canvas-v2__stage')
  const stageRect = await stage.boundingBox()
  const beforePan = await page.evaluate(() => JSON.stringify(window.loadingTest.canvas.getState().canvasOffset))
  await page.mouse.move(stageRect.x + stageRect.width - 150, stageRect.y + stageRect.height - 100)
  await page.mouse.down({ button: 'middle' })
  await page.mouse.move(stageRect.x + stageRect.width - 70, stageRect.y + stageRect.height - 60, { steps: 8 })
  await page.mouse.up({ button: 'middle' })
  await page.waitForFunction(previous => JSON.stringify(window.loadingTest.canvas.getState().canvasOffset) !== previous, beforePan, { timeout: 3000 }).catch(async error => {
    console.error({ stageRect, beforePan, after: await page.evaluate(() => ({ offset: window.loadingTest.canvas.getState().canvasOffset, target: document.elementFromPoint(innerWidth - 150, innerHeight - 100)?.outerHTML.slice(0, 600) })) })
    await page.screenshot({ path: path.join(output, 'ready-pan-failure.png') })
    throw error
  })
  assert.equal(await page.locator('.canvas-loading-bar canvas').count(), 0, 'GPU effect must unmount after fade')
  assert.equal(await page.locator('[data-node-id="n2"]').count(), 0, 'distant nodes stay virtualized')
  await page.screenshot({ path: path.join(output, 'ready.png') })
  // New nodes and viewport movement must not reopen the initial loading screen.
  await page.evaluate(() => window.loadingTest.canvas.getState().addNode({ kind: 'text', position: { x: 120, y: 140 }, select: true }))
  await page.waitForTimeout(400)
  assert.equal(await page.locator('.canvas-loading-overlay').count(), 0)
  // Fast reads still protect the old project, without flashing a progress bar.
  for (const kind of ['empty', 'text']) {
    await page.evaluate(kind => {
      window.progressShown = false
      window.progressObserver = new MutationObserver(() => {
        if (document.querySelector('.canvas-loading-bar')) window.progressShown = true
      })
      window.progressObserver.observe(document.body, { subtree: true, childList: true })
      window.loadingTest.load(kind, 0)
    }, kind)
    await page.waitForFunction(() => !document.querySelector('.canvas-loading-overlay') && !window.loadingTest.opening.getState().reading)
    assert.equal(await page.locator('.canvas-loading-underlay').evaluate(el => el.inert), false)
    assert.equal(await page.evaluate(() => { window.progressObserver.disconnect(); return window.progressShown }), false)
    assert.equal(await page.locator('.canvas-loading-underlay').evaluate(el => getComputedStyle(el).opacity), '1')
  }
  // A failed media response must release the gate through the existing fallback.
  await page.route('**/image/**', route => route.fulfill({ status: 404, body: '' }))
  await page.evaluate(() => window.loadingTest.load('broken'))
  await page.waitForFunction(() => !document.querySelector('.canvas-loading-overlay'))
  await page.unroute('**/image/**')
  // A pending old project must not complete or hide the next project's loader.
  await page.route('**/image/**', route => { held.push(route) })
  await page.evaluate(() => window.loadingTest.load('slow', 650))
  await page.waitForSelector('.canvas-loading-underlay[inert]')
  assert.equal(await page.locator('.canvas-loading-bar').count(), 0)
  assert.equal(await page.locator('.generation-canvas-v2').count(), 0, 'outgoing project is not editable behind the deferred progress bar')
  await page.waitForFunction(() => document.querySelector('.canvas-loading-detail')?.textContent === '读取项目')
  await page.waitForFunction(() => document.querySelector('.canvas-loading-detail')?.textContent.includes('首屏预览'))
  await page.evaluate(() => window.loadingTest.load('new'))
  await page.waitForFunction(() => document.querySelector('.canvas-loading-detail')?.textContent.includes('首屏预览'))
  assert.equal(await page.locator('.canvas-loading-underlay').evaluate(el => el.inert), true)
  // Bypass the first scene's pending media from the sidebar, then return before it loads.
  await page.evaluate(() => window.loadingTest.switchProjectCanvas('empty'))
  await page.waitForFunction(() => document.querySelector('.generation-canvas-v2')?.dataset.viewportReady === 'true' && !document.querySelector('[data-node-id]'))
  assert.equal(await page.locator('.canvas-loading-overlay').count(), 0)
  await page.evaluate(() => window.loadingTest.switchProjectCanvas('main'))
  await page.locator('[data-node-id="n0"] img').first().waitFor({ state: 'attached' })
  assert.equal(await page.locator('.canvas-loading-underlay').evaluate(el => el.inert), false)
  assert.equal(await page.locator('.canvas-loading-overlay').count(), 0)
  await page.evaluate(() => window.loadingTest.canvas.getState().selectNode('n0'))
  await page.keyboard.press('Delete')
  await page.waitForFunction(() => !window.loadingTest.canvas.getState().nodes.some(n => n.id === 'n0'))
  await page.unroute('**/image/**')
  await Promise.all(held.splice(0).map(route => route.continue().catch(() => {})))
  await page.waitForFunction(() => !document.querySelector('.canvas-loading-overlay'))
  // Verify timeout and cancellation on the same production readiness observer.
  const timeoutResult = await page.evaluate(() => new Promise(resolve => {
    const root = document.createElement('div')
    const stop = window.loadingTest.observeCanvasReadiness(root, () => {}, partial => resolve(partial), 100)
    window.setTimeout(stop, 2000)
  }))
  assert.equal(timeoutResult, true)
  const cancelled = await page.evaluate(() => new Promise(resolve => {
    let called = false
    const stop = window.loadingTest.observeCanvasReadiness(document.createElement('div'), () => {}, () => { called = true }, 80)
    stop()
    setTimeout(() => resolve(called), 200)
  }))
  assert.equal(cancelled, false)
  // Metadata alone must not release a video preview; the first decoded frame does.
  const videoResult = await page.evaluate(() => new Promise(resolve => {
    const root = document.createElement('div')
    root.style.cssText = 'position:fixed;inset:0'
    root.innerHTML = '<section class="generation-canvas-v2" data-viewport-ready="true" data-node-render-count="1"><div class="generation-canvas-v2__stage" style="width:800px;height:600px"><article data-node-id="v"><video style="width:300px;height:200px"></video></article></div></section>'
    document.body.append(root)
    const video = root.querySelector('video')
    let state = 1, completedEarly = false, advanced = false
    Object.defineProperty(video, 'readyState', { get: () => state })
    const stop = window.loadingTest.observeCanvasReadiness(root, () => {}, partial => { completedEarly = !advanced; root.remove(); resolve({ partial, completedEarly }) }, 2000)
    setTimeout(() => { advanced = true; state = 2 }, 350)
    setTimeout(stop, 2200)
  }))
  assert.deepEqual(videoResult, { partial: false, completedEarly: false })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.evaluate(() => {
    const original = HTMLCanvasElement.prototype.getContext
    window.restoreCanvasContext = () => { HTMLCanvasElement.prototype.getContext = original }
    HTMLCanvasElement.prototype.getContext = function(type, ...args) { return type === 'webgl2' ? null : original.call(this, type, ...args) }
  })
  await page.evaluate(() => window.loadingTest.load('empty', 750))
  await page.waitForFunction(() => document.querySelector('.canvas-loading-bar canvas')?.dataset.backend === 'css')
  await page.waitForFunction(() => !document.querySelector('.canvas-loading-overlay'))
  await page.evaluate(() => window.restoreCanvasContext())
  console.log(JSON.stringify({ canvasOnlyLoading: true, continuousHandoff: true, realMediaGating: true, offscreenExcluded: true, incrementalProgress: true, emptyAndTextCanvas: true, failedMedia: true, projectSwitchCleanup: true, videoFirstFrame: true, blockedEditShortcuts: true, timeoutAndCancellation: true, reducedMotion: true, cssFallback: true }))
})
