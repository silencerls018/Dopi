// node tests/ux/canvas-new-node-highlight.e2e.mjs
/* global document, getComputedStyle, interactionTest, MutationObserver */
import assert from 'node:assert/strict'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture(
  'tests/ux/canvas-node-interactions.fixture.tsx',
  'canvas-new-node-highlight',
  async (page, { base }) => {
    page.setDefaultTimeout(8000)
    await page.route('**/*', (route) => (route.request().url().startsWith(base) ? route.continue() : route.abort()))
    await page.addInitScript(() => {
      localStorage.setItem('oxlyc:canvas:composer-pinned', 'false')
      localStorage.setItem('oxlyc.canvas-pet.v1', 'false')
    })
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await page.goto(base)
    await page.bringToFront()
    await page.waitForFunction(() => document.hasFocus() && document.querySelector('[data-viewport-ready=true]'))
    const card = (id) => page.locator(`.generation-canvas-v2-node[data-node-id="${id}"]`)
    const highlight = '.canvas-new-node-highlight'
    const running = highlight + '[data-state=running]'
    const video = card('new-video')
    const active = video.locator(running)
    const show = () => active.waitFor({ state: 'attached' })
    const pause = () => active.waitFor({ state: 'detached', timeout: 1300 })
    const state = () =>
      page.evaluate(() => {
        const { selectedNodeIds, persistRevision, canvasZoom, canvasOffset } = interactionTest.canvas.getState()
        return { selectedNodeIds, persistRevision, canvasZoom, canvasOffset }
      })
    const pan = async (dy) => {
      await page.mouse.move(585, 200)
      await page.mouse.wheel(0, dy)
    }

    // Hydrate four existing cards, including two far away. With two more cards the
    // normal minimap is available. Loading saved content must never mark it new.
    await page.evaluate(() => {
      const store = interactionTest.canvas.getState()
      const saved = store.readSnapshot()
      const old = saved.nodes.map((node, index) => ({
        ...node,
        id: 'old-' + index,
        position: { x: 2000, y: index * 450 },
      }))
      store.restoreSnapshot({ ...saved, nodes: [...saved.nodes, ...old] })
      store.selectNode('node-0')
    })
    await page.waitForTimeout(600)
    assert.equal(await page.locator(running).count(), 0)
    const before = await state()
    await page.evaluate((running) => {
      // Observe painted UI state without using the production timer or a fake clock.
      const clock = { started: null, elapsed: 0, starts: 0 }
      interactionTest.highlightClock = clock
      const observer = new MutationObserver(() => {
        const visible = !!document.querySelector('.generation-canvas-v2-node[data-node-id="new-video"] ' + running)
        if (visible && clock.started === null) {
          clock.started = performance.now()
          clock.starts++
        } else if (!visible && clock.started !== null) {
          clock.elapsed += performance.now() - clock.started
          clock.started = null
        }
      })
      observer.observe(document.querySelector('.generation-canvas-v2__stage'), {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ['data-state'],
      })
      const store = interactionTest.canvas.getState()
      const saved = store.readSnapshot()
      const added = ['text', 'video'].map((kind, index) => ({
        id: 'new-' + kind,
        kind,
        categoryId: 'shots',
        status: 'idle',
        title: 'Test ' + kind,
        position: { x: 80 + index * 500, y: 800 },
        size: { width: 320, height: 200 },
        meta: { userResized: true },
      }))
      store.applyExternalGraph({ ...saved, nodes: [...saved.nodes, ...added] })
    }, running)
    await video.waitFor({ state: 'attached' })
    assert.ok((await video.boundingBox()).y > page.viewportSize().height, 'Overscan mounted a card below the screen')
    const pins = page.locator('[data-minimap-new-count="2"]')
    await pins.waitFor({ state: 'attached' })
    assert.equal(await pins.evaluate((el) => el.getAnimations({ subtree: true }).length), 0)
    await page.waitForTimeout(4200)
    const after = await state()
    assert.deepEqual({ ...after, persistRevision: before.persistRevision }, before, 'Creation must not seize the view')
    await pan(160)
    await page.waitForTimeout(500)
    const sliver = await video.boundingBox()
    assert.ok(sliver.y < 800 && sliver.y + sliver.height / 2 > 800, 'A small portion is now in view')
    assert.equal(await page.evaluate(() => interactionTest.highlightClock.starts), 0)
    assert.equal(await pins.count(), 1)
    console.log('PASS hydration, assistant batch, static minimap and no time consumed in overscan or on a sliver')

    await pan(520)
    await show()
    await card('new-text').locator(running).waitFor({ state: 'attached' })
    assert.deepEqual((await state()).selectedNodeIds, ['node-0'])
    assert.equal(await active.evaluate((el) => getComputedStyle(el).pointerEvents), 'none')
    assert.ok(await active.evaluate((el) => el.getAnimations({ subtree: true }).length > 0))
    const rect = await video.boundingBox()
    await video.click({ position: { x: 40, y: 50 } })
    await page.waitForTimeout(800)
    assert.deepEqual((await state()).selectedNodeIds, ['new-video'])
    assert.deepEqual(await video.boundingBox(), rect, 'Card geometry must stay fixed while glowing')
    await pan(-680)
    await pause()
    await page.waitForTimeout(4100)
    assert.equal(await active.count(), 0)
    await pan(680)
    await show()

    // A hidden workspace can keep its full layout, and an app modal can cover
    // the canvas without blurring the window. Neither should consume time.
    const shell = page.locator('.workbench-shell')
    await shell.evaluate((el) => {
      el.inert = true
      el.setAttribute('aria-hidden', 'true')
      el.style.visibility = 'hidden'
    })
    await pause()
    await page.waitForTimeout(750)
    await shell.evaluate((el) => {
      el.inert = false
      el.removeAttribute('aria-hidden')
      el.style.visibility = ''
    })
    await show()
    await page.evaluate(() => {
      const modal = document.body.appendChild(document.createElement('div'))
      modal.id = 'cover'
      modal.setAttribute('role', 'dialog')
      modal.setAttribute('aria-modal', 'true')
      modal.style.cssText = 'position:fixed;inset:0;z-index:10000;background:black'
    })
    await pause()
    await page.waitForTimeout(750)
    await page.locator('#cover').evaluate((el) => el.remove())
    await show()
    await page.locator(highlight).first().waitFor({ state: 'detached' })
    const { elapsed, starts } = await page.evaluate(() => interactionTest.highlightClock)
    assert.ok(elapsed >= 3750 && elapsed < 4500, `Expected four visible seconds, got ${elapsed} ms`)
    assert.equal((await state()).persistRevision, after.persistRevision)
    await page.locator('[data-minimap-new-count]').waitFor({ state: 'detached' })
    await pan(-680)
    await page.waitForTimeout(350)
    await pan(680)
    await page.waitForTimeout(600)
    assert.equal(await page.evaluate(() => interactionTest.highlightClock.starts), starts)
    console.log(
      'PASS click-through, geometry, offscreen pause, hidden workspace, modal and no replay:',
      Math.round(elapsed),
      'ms',
    )

    // A direct insertion uses a different store action. Undo mid-highlight, then
    // verify that redoing the edit does not schedule another celebration.
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const addImage = (categoryId, y) =>
      page.evaluate(
        ({ categoryId, y }) =>
          interactionTest.canvas.getState().addNode({
            kind: 'image',
            categoryId,
            position: { x: 260, y },
            size: { width: 300, height: 180 },
            select: false,
            exactPosition: true,
          }).id,
        { categoryId, y },
      )
    const id = await addImage('shots', 700)
    const indicator = card(id).locator(highlight)
    await indicator.waitFor({ state: 'visible' })
    assert.equal(await indicator.evaluate((el) => el.getAnimations({ subtree: true }).length), 0)
    await page.evaluate(() => interactionTest.canvas.getState().undo())
    await card(id).waitFor({ state: 'detached' })
    await page.evaluate(() => interactionTest.canvas.getState().redo())
    await card(id).waitFor()
    await page.waitForTimeout(600)
    assert.equal(await indicator.count(), 0)
    assert.equal(await page.locator('[data-minimap-new-count]').count(), 0)
    console.log('PASS direct empty image creation, reduced motion, undo and redo')

    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await page.getByRole('button', { name: '隐藏小地图', exact: true }).click()
    await page.locator('.generation-canvas-v2__minimap').waitFor({ state: 'detached' })
    await page.evaluate(() => interactionTest.setCanvasPerformanceMode(true))
    const far = await addImage('shots', 4800)
    const locate = page.locator('.canvas-new-node-locator button:first-child')
    await locate.waitFor()
    const away = await state()
    assert.equal(await card(far).count(), 0, 'An unmounted card still needs a locator')
    await locate.click()
    await locate.waitFor({ state: 'hidden' })
    const marker = card(far).locator(highlight)
    await marker.waitFor({ state: 'visible' })
    assert.equal(await marker.evaluate((el) => el.getAnimations({ subtree: true }).length), 0)
    const centered = await state()
    assert.equal(centered.canvasZoom, away.canvasZoom)
    assert.deepEqual(centered.selectedNodeIds, away.selectedNodeIds)
    const box = await card(far).boundingBox()
    const stage = await page.locator('.generation-canvas-v2__stage').boundingBox()
    for (const [axis, size] of [
      ['x', 'width'],
      ['y', 'height'],
    ]) {
      assert.ok(Math.abs(box[axis] + box[size] / 2 - stage[axis] - stage[size] / 2) < 2)
    }
    await page.evaluate(() => interactionTest.canvas.getState().undo())
    await card(far).waitFor({ state: 'detached' })
    await page.evaluate(() => interactionTest.setCanvasPerformanceMode(false))
    await page.getByRole('button', { name: '显示小地图', exact: true }).click()
    console.log('PASS opt-in location with the minimap hidden, preserved zoom/selection and static performance mode')

    const cast = await addImage('cast', 120)
    await page.waitForTimeout(4150)
    assert.equal(await card(cast).count(), 0)
    assert.equal(await page.locator('[data-minimap-new-count]').count(), 0)
    assert.equal(await locate.count(), 0, 'No locator from another category')
    await page.locator('.canvas-category-strip button[data-category-id="cast"]').click()
    await card(cast).locator(running).waitFor({ state: 'attached' })
    // Drive the actual run transitions with fixture media, without a model call.
    await page.evaluate((id) => {
      const store = interactionTest.canvas.getState()
      store.appendNodeRun(id, { status: 'running' })
      store.addNodeResult(id, { id: 'fixture-success', type: 'image', url: '/image/2.png', createdAt: Date.now() })
    }, cast)
    await page.locator(`[data-generation-complete="${cast}"][data-burst=true]`).waitFor()
    assert.equal(await card(cast).locator(highlight).count(), 0)
    assert.equal(await page.evaluate(() => interactionTest.audit.generationRequests), 0)
    console.log('PASS waiting in another category, then yielding to completion without generation requests')
  },
)
