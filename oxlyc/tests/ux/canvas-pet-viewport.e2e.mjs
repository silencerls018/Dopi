// node tests/ux/canvas-pet-viewport.e2e.mjs
import assert from 'node:assert/strict'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-pet.fixture.tsx', 'canvas-pet-viewport', async (page, { base }) => {
  page.setDefaultTimeout(7000)
  await page.setViewportSize({ width: 1360, height: 840 })
  await page.addInitScript(() => localStorage.setItem('oxlyc.canvas-pet.v1', 'true'))
  await page.goto(base)
  await page.locator('.generation-canvas-v2[data-viewport-ready="true"]').waitFor()
  const pet = page.locator('[data-canvas-pet]')
  const garden = page.locator('[data-pet-garden]')
  const shot = page.locator('.generation-canvas-v2-node[data-node-id="shot-1"]')
  await Promise.all([pet.waitFor(), garden.waitFor(), shot.waitFor()])

  // Checking after pointerup alone misses the transient disappearance.
  await page.evaluate(() => {
    const errors = new Set()
    const stage = document.querySelector('.generation-canvas-v2__stage')
    window.petTrace = { phase: 'start', errors }
    const sample = () => {
      const moving = stage.matches('[data-viewport-moving="true"], [data-dragging="true"], [data-panning], [data-space-pan]')
      for (const selector of ['[data-canvas-pet] .canvas-pet-sprite', '[data-pet-garden]']) {
        const el = document.querySelector(selector)
        if (!el?.checkVisibility({ opacityProperty: true, visibilityProperty: true })) {
          errors.add(window.petTrace.phase + ' hid ' + selector)
        } else if (moving) {
          const { x, y, width, height } = el.getBoundingClientRect()
          const hit = document.elementFromPoint(x + width / 2, y + height / 2)
          if (hit?.closest('[data-pet-layer]')) errors.add(window.petTrace.phase + ' blocked by ' + selector)
        }
      }
      window.petTrace.frame = requestAnimationFrame(sample)
    }
    sample()
  })
  async function gesture(phase, property, perform) {
    const before = await shot.boundingBox()
    await page.evaluate(name => { window.petTrace.phase = name }, phase)
    await perform()
    // Verify the gesture moved the rendered node and that the pet has made way.
    await page.waitForFunction(({ property, value }) => {
      const stage = document.querySelector('.generation-canvas-v2__stage')
      if (stage.matches('[data-viewport-moving="true"], [data-dragging="true"], [data-panning], [data-space-pan]')) return false
      const box = selector => document.querySelector(selector)?.getBoundingClientRect()
      const shot = box('.generation-canvas-v2-node[data-node-id="shot-1"]')
      if (!shot || Math.abs(shot[property] - value) < 10) return false
      return ['[data-canvas-pet]', '[data-pet-garden]'].every(selector => {
        const r = box(selector)
        return r?.width && r.height && (r.right <= shot.left || r.left >= shot.right || r.bottom <= shot.top || r.top >= shot.bottom)
      })
    }, { property, value: before[property] })
  }

  // Start a fresh wheel gesture directly over each button, including the
  // exposed side of the flower bed while the pet stands in its middle.
  await gesture('wheel over pet', 'y', async () => {
    await pet.hover()
    await page.mouse.wheel(0, -40)
  })
  await gesture('wheel over garden', 'y', async () => {
    await garden.hover({ position: { x: 18, y: 26 } })
    await page.mouse.wheel(0, 40)
  })
  await page.mouse.move(400, 180)
  await gesture('wheel pan', 'y', () => page.mouse.wheel(0, -120))
  await gesture('wheel zoom', 'width', async () => {
    await page.keyboard.down('Control')
    await page.mouse.wheel(0, -120)
    await page.keyboard.up('Control')
  })
  await gesture('middle pan', 'x', async () => {
    await page.mouse.down({ button: 'middle' })
    await page.mouse.move(500, 200, { steps: 10 })
    await page.mouse.up({ button: 'middle' })
  })
  await gesture('space pan', 'x', async () => {
    await page.keyboard.down('Space')
    await page.mouse.down()
    await page.mouse.move(420, 160, { steps: 10 })
    await page.mouse.up()
    await page.keyboard.up('Space')
  })
  const target = await pet.boundingBox()
  await gesture('node drag', 'x', async () => {
    const node = await shot.boundingBox()
    await page.mouse.move(node.x + node.width / 2, node.y + node.height / 2)
    await page.mouse.down()
    // Overlap her with the card, while releasing the pointer outside her
    // hands. Releasing directly over the pet now opens her local assistant.
    await page.mouse.move(target.x - 28, target.y + target.height / 2, { steps: 14 })
    await page.mouse.up()
  })
  const dropped = await shot.boundingBox()
  assert.equal(await page.locator('[data-pet-chat]').count(), 0)
  assert.ok(dropped.x < target.x && dropped.y < target.y && dropped.x + dropped.width > target.x + target.width &&
    dropped.y + dropped.height > target.y + target.height, 'Drag must cover the previous pet position')
  const errors = await page.evaluate(() => {
    cancelAnimationFrame(window.petTrace.frame)
    return [...window.petTrace.errors]
  })
  assert.deepEqual(errors, [], 'Pet and garden must stay visible and let canvas gestures through')
  await pet.click({ button: 'right' })
  await page.locator('[data-pet-action="home"]').waitFor()
  console.log('PASS wheel over pet/garden, uninterrupted pan and zoom, node avoidance and pet menu after drag')
})
