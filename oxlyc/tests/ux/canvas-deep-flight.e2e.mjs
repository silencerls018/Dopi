import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

const runFixture = process.env.DOPI_ILLUSTRATED_ELECTRON === '1'
  ? (await import('./helpers/foliageDesktopFixture.mjs')).withFoliageDesktopFixture : withProductionFixture

await runFixture('tests/ux/canvas-vesper-cloud.fixture.tsx', 'canvas-deep-flight', async (page, { base, output }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.addInitScript(() => {
    localStorage.setItem('oxlyc:canvas:composer-pinned', 'false')
    // A single frame can set eye in multiple passes. Count only distinct positions
    // in the active flight canvas, not renders of the lightweight background.
    const gl = WebGL2RenderingContext.prototype
    const lookup = gl.getUniformLocation
    const write = gl.uniform3f
    const eyes = new WeakSet()
    gl.getUniformLocation = function (program, name) {
      const loc = lookup.call(this, program, name)
      if (loc && name === 'eye') eyes.add(loc)
      return loc
    }
    window.flightTrack = []
    gl.uniform3f = function (loc, x, y, z) {
      write.call(this, loc, x, y, z)
      if (!eyes.has(loc) || this.canvas.parentElement?.dataset.flight !== 'true') return
      const last = window.flightTrack.at(-1)
      if (!last || last.x !== x || last.y !== y || last.z !== z) window.flightTrack.push({ x, y, z })
    }
  })
  await page.route('**/image/*.png', route => route.fulfill({
    path: path.resolve('resources/onboarding-demo/shot-2.jpg'), contentType: 'image/jpeg',
  }))
  const isVolume = item => new URL(item.url()).pathname === '/canvas-scenes/nebula-flight.bin'
  let requests = 0
  page.on('request', request => { if (isVolume(request)) requests++ })
  const settings = async () => {
    await page.locator('[data-canvas-appearance-trigger]').click()
    await page.locator('[data-appearance-tab=motion]').click()
  }
  const closeSettings = () => page.getByRole('button', { name: '关闭画布设置', exact: true }).click()
  const toggle = page.getByTestId('vesper-flight')
  const cloud = '[data-illustrated-scene="vesperCloud"]'
  const scene = page.locator(cloud)
  const lightweight = page.locator(cloud + ':not([data-flight="true"])[data-scene-status="ready"] canvas')
  const flying = page.locator(cloud + '[data-flight="true"][data-scene-status="ready"] canvas')
  const still = page.locator(cloud + '[data-scene-status="static"] img')
  const positions = () => page.evaluate(() => interactionTest.canvas.getState().nodes.map(n => n.position))
  const depth = () => page.evaluate(() => window.flightTrack.at(-1).z)
  const atZoom = async zoom => {
    await page.waitForFunction(target => Math.abs(interactionTest.canvas.getState().canvasZoom - target) < 0.00001, zoom)
    await page.waitForFunction(() => !document.querySelector('.generation-canvas-v2__stage').hasAttribute('data-viewport-moving'))
  }

  await page.goto(base + '?zoom=1')
  await page.bringToFront()
  await page.locator('[data-node-id="node-0"]').waitFor()
  await page.evaluate(() => interactionTest.canvas.getState().clearSelection())
  const nodes = await positions()
  await settings()
  await page.getByRole('radio', { name: '暮光星云', exact: true }).click()
  await lightweight.waitFor()
  assert.equal(await toggle.isChecked(), false)
  assert.equal(requests, 0, 'Choosing the standard Vesper Cloud must not load the full volume')

  const incoming = page.waitForResponse(isVolume)
  await toggle.press('Space')
  assert.equal(await toggle.isChecked(), true)
  await closeSettings()
  const response = await incoming
  assert.equal(response.status(), 200)
  assert.equal(response.headers()['content-type'], 'application/octet-stream')
  assert.equal(response.headers()['content-encoding'], undefined, 'The renderer decompresses the binary once')
  await flying.waitFor()
  assert.equal(await scene.locator('canvas').count(), 1)
  assert.equal(await scene.locator('video').count(), 0)
  // With no input the camera must advance along the route by more than idle parallax.
  await page.waitForFunction(() => {
    const track = window.flightTrack
    return track.length >= 8 && track[0].z - track.at(-1).z > 0.10
  })
  const cruise = await depth()
  const rect = await page.locator('.generation-canvas-v2__stage').boundingBox()
  const x = rect.x + rect.width * 0.74, y = rect.y + rect.height * 0.65
  await page.mouse.move(x, y)
  await page.keyboard.down('Control')
  try { await page.mouse.wheel(0, -120) } finally { await page.keyboard.up('Control') }
  await atZoom(1.24)
  const wheel = await depth()
  assert.ok(cruise - wheel > 0.06, 'Wheel zoom must also move the flight camera')
  await page.mouse.dblclick(x, y)
  await atZoom(2)
  const near = await depth()
  assert.ok(wheel - near > 0.06, 'Double-click must move away from the current wheel position')
  await page.mouse.dblclick(rect.x + rect.width / 2, rect.y + rect.height / 2)
  await atZoom(0.2)
  const far = await depth()
  assert.ok(far - near > 0.26, 'Zooming out must reverse the camera movement during flight')
  assert.deepEqual(await positions(), nodes)
  await page.screenshot({ path: path.join(output, 'flight.png') })

  // Reload with the stored opt-in but OS motion disabled. No flight data may be requested.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await still.waitFor()
  const beforeReload = requests
  await page.reload()
  await still.waitFor()
  await still.evaluate(image => image.decode())
  await settings()
  assert.equal(await toggle.isChecked(), true, 'Flight preference should survive reload')
  assert.equal(await toggle.isDisabled(), true)
  assert.equal(await scene.locator('canvas').count(), 0)
  assert.equal(requests, beforeReload)
  await closeSettings()
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await flying.waitFor()
  await settings()
  await toggle.press('Space')
  assert.equal(await toggle.isChecked(), false)
  await closeSettings()
  await lightweight.waitFor()
  assert.equal(await scene.locator('canvas').count(), 1)
  const afterDisable = requests
  await page.reload()
  await lightweight.waitFor()
  assert.equal(requests, afterDisable)
  assert.equal(await page.evaluate(() => interactionTest.audit.generationRequests), 0)
  console.log('PASS opt-in deep flight, offline volume, camera motion, zoom, reload, reduced motion, light mode', {
    cruise, wheel, near, far, requests,
  })
})
