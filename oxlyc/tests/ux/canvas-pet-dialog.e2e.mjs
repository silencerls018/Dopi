// node tests/ux/canvas-pet-dialog.e2e.mjs
import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-pet.fixture.tsx', 'canvas-pet-dialog', async (page, { base, output }) => {
  await page.addInitScript(() => localStorage.setItem('oxlyc.canvas-pet.v1', 'true'))
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto(base)
  const pet = page.locator('[data-canvas-pet]')
  const panel = page.locator('[data-pet-chat]')
  const input = panel.locator('textarea')
  const handle = panel.locator('.pet-dialog__surface .pet-dialog__title strong')
  const host = page.locator('.workbench-generation__canvas')
  const drag = async (dx, dy) => {
    const { x, y } = await handle.boundingBox()
    await page.mouse.move(x + 6, y + 6)
    await page.mouse.down()
    await page.mouse.move(x + 6 + dx, y + 6 + dy, { steps: 10 })
    await page.mouse.up()
    await page.locator('[data-pet-chat][data-moving]').waitFor({ state: 'detached' })
  }
  const spriteSize = () => pet.locator('.canvas-pet-sprite').evaluate(el => [el.offsetWidth, el.offsetHeight])
  const snapshot = () => page.evaluate(() => window.petTest.snapshot())
  await page.locator('[data-viewport-ready="true"]').waitFor()
  await pet.waitFor()
  // Image headers populate the fixture asynchronously. Compare the same
  // settled document on both sides of the panel drag.
  await page.waitForFunction(() => window.petTest.snapshot().nodes.every(n => n.meta.imageWidth && n.meta.imageHeight))
  const size = await spriteSize()
  await pet.dblclick()
  await input.waitFor()
  assert.deepEqual(await spriteSize(), size)
  const before = await snapshot()
  const actor = await pet.boundingBox()
  const initial = await panel.boundingBox()
  await drag(-164, -122)
  const moved = await panel.boundingBox()
  assert.ok(Math.abs(moved.x - initial.x + 164) <= 1 && Math.abs(moved.y - initial.y + 122) <= 1)
  assert.equal(await panel.getAttribute('data-tail'), null)
  assert.deepEqual(await pet.boundingBox(), actor)
  assert.deepEqual(await snapshot(), before)
  await input.fill('拖动后保留这段草稿')
  await panel.locator('[data-pet-agent]').click()
  await panel.locator('[data-pet-picker]').waitFor()
  await page.keyboard.press('Escape')
  await panel.locator('[data-pet-picker]').waitFor({ state: 'hidden' })
  assert.equal((await panel.boundingBox()).y, moved.y, 'Resizing the contents cannot reattach the bubble')
  await page.screenshot({ path: path.join(output, 'moved.png') })
  await drag(1300, 900)
  const fits = async () => {
    const [canvas, box] = await Promise.all([host.boundingBox(), panel.boundingBox()])
    assert.ok(box.x >= canvas.x && box.y >= canvas.y &&
      box.x + box.width <= canvas.x + canvas.width && box.y + box.height <= canvas.y + canvas.height)
  }
  await fits()
  await page.setViewportSize({ width: 750, height: 480 })
  await page.waitForFunction(() => document.querySelector('[data-pet-chat]').getBoundingClientRect().bottom <= innerHeight)
  await fits()
  await drag(-1100, -900)
  await fits()
  await panel.getByRole('button', { name: '收起助手' }).click()
  await pet.dblclick()
  await panel.locator('textarea').waitFor()
  assert.ok(await panel.getAttribute('data-tail'), 'A new conversation bubble starts beside the pet')
  assert.equal(await input.inputValue(), '拖动后保留这段草稿')
  console.log('PASS independent title drag, viewport bounds, agent picker, anchored reopen and consistent sprite size')
})
