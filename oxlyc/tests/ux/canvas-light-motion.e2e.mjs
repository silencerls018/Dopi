import assert from 'node:assert/strict'
import { withProductionFixture } from './productionFixture.mjs'

const runFixture = process.env.DOPI_ILLUSTRATED_ELECTRON === '1'
  ? (await import('./helpers/foliageDesktopFixture.mjs')).withFoliageDesktopFixture : withProductionFixture

await runFixture('tests/ux/canvas-foliage.fixture.tsx', 'canvas-light-motion', async (page, { base }) => {
  await page.setViewportSize({ width: 1400, height: 880 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.addInitScript(() => {
    localStorage.setItem('oxlyc:canvas:composer-pinned', 'false')
    localStorage.setItem('oxlyc.canvas-appearance.v1', JSON.stringify({
      style: 'dots', color: 'mistBlue', starfield: true, starfieldStyle: 'galaxy',
    }))
    // Count actual draws with new shader times. A moving graph over frozen stars
    // would still change screenshots, and a scheduled RAF may do no drawing.
    const gl = WebGL2RenderingContext.prototype
    const location = gl.getUniformLocation, set = gl.uniform1f, draw = gl.drawArrays
    const uniforms = new WeakMap(), pending = new WeakMap()
    window.lightSamples = []
    gl.getUniformLocation = function (program, name) {
      const loc = location.call(this, program, name)
      if (loc && (name === 'uTime' || name === 'uDepth') && this.canvas.closest('[data-light-scene="galaxy"]')) uniforms.set(loc, name)
      return loc
    }
    gl.uniform1f = function (loc, value) {
      set.call(this, loc, value)
      const key = uniforms.get(loc)
      if (key) {
        const sample = pending.get(this) ?? {}
        sample[key] = value
        pending.set(this, sample)
      }
    }
    gl.drawArrays = function (...args) {
      draw.apply(this, args)
      if (!pending.has(this)) return
      const { uTime, uDepth } = pending.get(this)
      pending.delete(this)
      const stage = this.canvas.closest('.generation-canvas-v2__stage')
      if (!stage) return
      const { viewportMoving, dragging, connecting } = stage.dataset
      window.lightSamples.push({ at: performance.now(), uTime, uDepth, viewportMoving, dragging, connecting })
    }
  })
  await page.goto(base)
  await page.bringToFront()
  const node = page.locator('[data-node-id="node-0"]')
  const stage = page.locator('.generation-canvas-v2__stage')
  const graph = () => page.evaluate(() => {
    const { canvasZoom, canvasOffset, nodes } = interactionTest.canvas.getState()
    return { zoom: canvasZoom, offset: canvasOffset, positions: nodes.map(n => n.position) }
  })
  await node.waitFor()
  await page.locator('[data-light-scene="galaxy"][data-light-status="ready"] canvas').waitFor()
  await page.waitForFunction(() => window.lightSamples.length >= 8)
  await page.evaluate(() => interactionTest.canvas.getState().clearSelection())

  async function measure(label, flag, gesture) {
    await page.evaluate(() => { window.lightSamples.length = 0 })
    await gesture()
    const samples = await page.evaluate(key =>
      window.lightSamples.filter(frame => !key || frame[key] === 'true'), flag)
    const first = samples[0], last = samples.at(-1)
    const span = samples.length ? last.at - first.at : 0
    const seconds = samples.length ? last.uTime - first.uTime : 0
    // Galaxy's original starSpeed=.5 gives .05 depth units per shader second at speed=1.
    const travel = seconds ? (last.uDepth - first.uDepth) / seconds / .05 : 0
    console.log(label, {
      frames: samples.length,
      fps: span ? ((samples.length - 1) * 1000 / span).toFixed(1) : 0,
      shaderSecondsPerSecond: span ? (seconds * 1000 / span).toFixed(2) : 0,
      travelVsOriginal: travel.toFixed(2),
    })
    assert.ok(samples.length >= 3 && span > 200 && seconds > 0, label + ': stars must keep animating throughout the gesture')
    assert.ok(travel > 0 && travel < 1, label + ': stars should move at a calmer pace than the original')
  }
  // Measure in the renderer, so settling a connection (or a busy test host)
  // cannot consume the entire observation window before the first browser frame.
  const hold = () => page.waitForFunction(() => {
    const frames = window.lightSamples
    return frames.length >= 8 && frames.at(-1).at - frames[0].at >= 550
  }, null, { timeout: 4500 })
  const wheel = async delta => {
    for (let i = 0; i < 12; i++) {
      await page.mouse.wheel(0, delta)
      await page.waitForTimeout(52)
    }
  }
  const viewportStopped = () => page.waitForFunction(() =>
    !document.querySelector('.generation-canvas-v2__stage').hasAttribute('data-viewport-moving'))

  await page.mouse.move(1170, 670)
  await viewportStopped()
  await measure('Idle', null, hold)
  const initial = await graph()
  await measure('Wheel pan', 'viewportMoving', () => wheel(6))
  await viewportStopped()
  const pan = await graph()
  assert.notEqual(pan.offset.y, initial.offset.y)
  assert.equal(pan.zoom, initial.zoom)
  await page.keyboard.down('Control')
  try {
    await measure('Ctrl + wheel zoom', 'viewportMoving', () => wheel(9))
  } finally {
    await page.keyboard.up('Control')
  }
  await viewportStopped()
  const zoomed = await graph()
  assert.ok(zoomed.zoom < pan.zoom)
  assert.deepEqual(zoomed.positions, initial.positions)

  const box = await node.boundingBox()
  await page.mouse.move(box.x + 70, box.y + 60)
  await page.mouse.down()
  await page.mouse.move(box.x + 100, box.y + 75, { steps: 4 })
  assert.equal(await stage.getAttribute('data-dragging'), 'true')
  await measure('Node drag', 'dragging', async () => {
    for (let i = 1; i <= 10; i++) {
      await page.mouse.move(box.x + 100 + 6 * i, box.y + 75)
      await page.waitForTimeout(55)
    }
  })
  await page.mouse.up()
  await page.waitForFunction(x => interactionTest.canvas.getState().nodes[0].position.x !== x, initial.positions[0].x)
  await page.evaluate(() => interactionTest.canvas.getState().selectNode('node-0'))
  const handle = await node.locator('.generation-canvas-v2-node__magnetic-handle[data-side="right"]').boundingBox()
  const target = await page.locator('[data-node-id="node-1"]').boundingBox()
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2)
  await page.mouse.down()
  await page.mouse.move(handle.x + 55, handle.y + 20, { steps: 4 })
  await measure('Connection', 'connecting', hold)
  await page.mouse.move(target.x + target.width / 2, target.y + 50, { steps: 10 })
  await page.mouse.up()
  await page.waitForFunction(() => interactionTest.canvas.getState().edges.length === 1)
  await page.mouse.move(1170, 670)
  await viewportStopped()
  await measure('Idle after release', null, hold)
  assert.equal(await page.evaluate(() => interactionTest.audit.generationRequests), 0)
})
