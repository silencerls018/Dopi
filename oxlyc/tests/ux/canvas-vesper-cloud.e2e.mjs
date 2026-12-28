import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

const runFixture = process.env.DOPI_ILLUSTRATED_ELECTRON === '1'
  ? (await import('./helpers/foliageDesktopFixture.mjs')).withFoliageDesktopFixture : withProductionFixture

await runFixture('tests/ux/canvas-vesper-cloud.fixture.tsx', 'canvas-vesper-cloud', async (page, { base, output }) => {
  await page.setViewportSize({ width: 1600, height: 900 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.addInitScript(() => {
    localStorage.setItem('oxlyc:canvas:composer-pinned', 'false')
    localStorage.setItem('oxlyc.canvas-appearance.v1', JSON.stringify({ style: 'grid', color: 'mistBlue', starfield: false }))

    // Observe what Three sends to the shader. A zoomed DOM canvas or moving
    // nodes alone cannot pass this check. No changes to renderer timing or inputs.
    const gl = WebGL2RenderingContext.prototype
    const lookup = gl.getUniformLocation
    const set = gl.uniform3f
    const eyes = new WeakSet()
    gl.getUniformLocation = function (program, name) {
      const loc = lookup.call(this, program, name)
      if (loc && name === 'eye') eyes.add(loc)
      return loc
    }
    gl.uniform3f = function (loc, x, y, z) {
      set.call(this, loc, x, y, z)
      if (eyes.has(loc) && this.canvas.parentElement?.dataset.illustratedScene === 'vesperCloud') {
        window.cloudDepth = z
      }
    }
  })
  await page.route('**/image/*.png', route => route.fulfill({
    path: path.resolve('resources/onboarding-demo/shot-2.jpg'), contentType: 'image/jpeg',
  }))
  const scene = page.locator('[data-illustrated-scene="vesperCloud"]')
  const stage = page.locator('.generation-canvas-v2__stage')
  const state = () => page.evaluate(() => {
    const s = interactionTest.canvas.getState()
    const layer = document.querySelector('.generation-canvas-v2__canvas')
    const view = new DOMMatrixReadOnly(getComputedStyle(layer).transform)
    return { zoom: view.a, offset: { x: view.e, y: view.f }, nodes: s.nodes.map(n => n.position) }
  })
  const depth = () => page.evaluate(() => window.cloudDepth)
  const atZoom = async zoom => {
    await page.waitForFunction(z => Math.abs(interactionTest.canvas.getState().canvasZoom - z) < 0.00001, zoom)
    await page.waitForFunction(() => !document.querySelector('.generation-canvas-v2__stage').hasAttribute('data-viewport-moving'))
  }
  const wheel = async delta => {
    await page.keyboard.down('Control')
    try { await page.mouse.wheel(0, delta) } finally { await page.keyboard.up('Control') }
  }

  await page.goto(base + '?zoom=1')
  await page.bringToFront()
  const node = page.locator('[data-node-id="node-0"]')
  await node.waitFor()
  await page.evaluate(() => interactionTest.canvas.getState().clearSelection())
  const initial = await state()
  await page.locator('[data-canvas-appearance-trigger]').click()
  await page.locator('[data-appearance-tab=motion]').click()
  const option = page.getByRole('radio', { name: '暮光星云', exact: true })
  await option.click()
  assert.equal(await option.getAttribute('aria-checked'), 'true')
  const brightness = page.locator('[data-light-brightness="vesperCloud"]')
  assert.equal(await brightness.inputValue(), '60')
  await page.locator('[data-illustrated-scene="vesperCloud"][data-scene-status="ready"] canvas').waitFor()
  await brightness.fill('0')
  await scene.locator('canvas').waitFor({ state: 'detached' })
  assert.equal(await scene.evaluate(el => getComputedStyle(el).opacity), '0')
  await brightness.fill('60')
  await page.getByRole('button', { name: '关闭画布设置', exact: true }).click()
  await page.locator('[data-illustrated-scene="vesperCloud"][data-scene-status="ready"] canvas').waitFor()
  await page.waitForFunction(() => Number.isFinite(window.cloudDepth))
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('oxlyc.canvas-appearance.v1')).starfieldStyle), 'vesperCloud')
  assert.equal(await scene.evaluate(el => getComputedStyle(el).pointerEvents), 'none')
  assert.equal(await scene.locator('video').count(), 0)
  assert.deepEqual(await state(), initial)

  // A media double-click still opens the image, never the stage's zoom gesture.
  await node.locator('.generation-canvas-v2-node__preview').dblclick()
  const dialog = page.locator('[role="dialog"][aria-modal="true"]')
  await dialog.waitFor()
  assert.match(await dialog.locator('img').first().getAttribute('src'), /\/image\/0\.png/)
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'detached' })
  assert.equal((await state()).zoom, initial.zoom)

  const rect = await stage.boundingBox()
  const point = { x: Math.round(rect.width * 0.72), y: Math.round(rect.height * 0.65) }
  const x = rect.x + point.x, y = rect.y + point.y
  await page.mouse.move(x, y)
  await page.mouse.wheel(0, 50)
  await page.waitForFunction(y => new DOMMatrixReadOnly(getComputedStyle(document.querySelector('.generation-canvas-v2__canvas')).transform).f !== y, initial.offset.y)
  const panned = await state()
  assert.equal(panned.zoom, initial.zoom, 'Plain wheel remains a vertical pan')

  const start = await depth()
  await wheel(-60)
  await atZoom(Math.sqrt(1.24))
  const closer = await depth()
  assert.ok(start - closer > 0.035, `Wheel should advance the camera: ${start} -> ${closer}`)
  await wheel(60)
  await atZoom(1)
  const normal = await depth()
  assert.ok(normal - closer > 0.035, `Reverse wheel should pull back: ${closer} -> ${normal}`)

  // The clicked world point must arrive at the center, as before the new scene.
  const before = await state()
  await page.mouse.dblclick(x, y)
  await atZoom(2)
  const enlarged = await state()
  const near = await depth()
  assert.ok(normal - near > 0.25, `Double-click should travel into the cloud: ${normal} -> ${near}`)
  for (const axis of ['x', 'y']) {
    const world = (point[axis] - before.offset[axis]) / before.zoom
    const center = (axis === 'x' ? rect.width : rect.height) / 2
    assert.ok(Math.abs(world * enlarged.zoom + enlarged.offset[axis] - center) < 2, 'Stage keeps its zoom anchor')
  }
  await page.screenshot({ path: path.join(output, 'near.png') })
  await page.mouse.dblclick(rect.x + rect.width / 2, rect.y + rect.height / 2)
  await atZoom(0.2)
  const far = await depth()
  assert.ok(far - near > 0.47, `Second double-click should retreat: ${near} -> ${far}`)
  assert.deepEqual((await state()).nodes, initial.nodes)
  await page.screenshot({ path: path.join(output, 'far.png') })

  await page.emulateMedia({ reducedMotion: 'reduce' })
  const still = page.locator('[data-illustrated-scene="vesperCloud"][data-scene-status="static"] img')
  await still.waitFor()
  await still.evaluate(img => img.decode())
  assert.equal(await still.getAttribute('src'), './canvas-scenes/nebula.webp')
  assert.equal(await scene.locator('canvas').count(), 0)
  await wheel(-120)
  await atZoom(0.2 * 1.24)
  assert.equal(await scene.locator('canvas').count(), 0, 'Reduced motion still allows normal canvas zoom')
  assert.equal(await page.evaluate(() => interactionTest.audit.generationRequests), 0)
  console.log('PASS Vesper Cloud zoom, media preview, anchored double-click, plain wheel, reduced motion', { start, closer, normal, near, far })
})
