// node tests/ux/canvas-pet-resolution.e2e.mjs
import assert from 'node:assert/strict'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-pet.fixture.tsx', 'canvas-pet-resolution', async (page, { base }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.addInitScript(() => {
    localStorage.setItem('oxlyc.canvas-pet.v1', 'true')
    // Compare actual partial paints with a full repaint of the same frame.
    const put = CanvasRenderingContext2D.prototype.putImageData
    const checks = window.eyeChecks = {}
    CanvasRenderingContext2D.prototype.putImageData = function (image, x, y, ...region) {
      put.call(this, image, x, y, ...region)
      if (!region.length || !this.canvas.hasAttribute('data-pet-rig')) return
      const { width, height } = image
      if (checks[width]) return
      const reference = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true })
      reference.putImageData(image, 0, 0)
      const expected = reference.getImageData(0, 0, width, height).data
      const actual = this.getImageData(0, 0, width, height).data
      checks[width] = { mismatch: actual.findIndex((v, i) => expected[i] !== v), pixels: region[2] * region[3] }
    }
  })
  await page.goto(base)
  await page.locator('[data-viewport-ready="true"]').waitFor()
  const actor = page.locator('[data-canvas-pet]')
  const check = async (width, minimum, maximum = 616) => {
    await page.waitForFunction(([display, pixels, limit]) => {
      const el = document.querySelector('[data-canvas-pet]')
      const sprite = el?.querySelector('.canvas-pet-sprite')
      const canvas = sprite?.querySelector('canvas[data-pet-rig="ready"]')
      return el?.offsetWidth === display && sprite?.dataset.pose === el.dataset.petPose &&
        canvas?.width >= pixels && canvas.width <= limit && canvas.height === canvas.width
    }, [width, minimum, maximum])
    // Recheck after the physical box observation, not just the initial paint.
    const value = await actor.locator('canvas[data-pet-rig="ready"]').evaluate(async c => {
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      return c.width
    })
    assert.ok(value >= minimum && value <= maximum, `Expected ${minimum}–${maximum} pixels, got ${value}`)
    return value
  }
  const resize = async scale => {
    await page.evaluate(value => {
      const key = 'oxlyc.canvas-pet.scale.v1'
      localStorage.setItem(key, String(value))
      window.dispatchEvent(new StorageEvent('storage', { key, newValue: String(value), storageArea: localStorage }))
    }, scale)
    await actor.press('ArrowLeft')
  }
  const verifyGaze = async size => {
    const result = await page.waitForFunction(width => window.eyeChecks[width], size, { timeout: 4000 })
    const { mismatch, pixels } = await result.jsonValue()
    assert.equal(mismatch, -1, 'Looking around must match a full repaint, including transparent edges')
    assert.ok(pixels < size * size * .04, 'Only the eye region should be uploaded')
    console.log('PASS gaze repaint', size, pixels, '/', size * size)
    await page.evaluate(width => delete window.eyeChecks[width], size)
  }
  await actor.press('ArrowLeft')
  const original = await check(98, 196)
  await verifyGaze(original)
  await resize(3)
  const large = await check(294, 308)
  await verifyGaze(large)
  assert.ok(large > original, 'Scaling the figure must increase the actual drawing resolution')
  const box = await actor.boundingBox()
  await page.mouse.move(box.x + 85, box.y + 115)
  await page.mouse.down()
  await page.mouse.move(box.x + 145, box.y + 68, { steps: 5 })
  await page.locator('[data-carrying][data-pet-cheek="left"]').waitFor()
  const held = await check(294, large + 1)
  assert.ok(held <= 616, 'The higher-resolution cheek drawing does not need upsampling')
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await page.mouse.move(50, 50)
  await resize(1)
  assert.equal(await check(98, 196, original), original)
  await verifyGaze(original)
  console.log('PASS live scale changes at 2x device density, idle / enlarged / held', original, large, held)
}, { deviceScaleFactor: 2 })
