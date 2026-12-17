// node tests/ux/canvas-pet-rim.e2e.mjs
import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-pet.fixture.tsx', 'canvas-pet-rim', async (page, { base, output }) => {
  page.setDefaultTimeout(6500)
  await page.setViewportSize({ width: 1360, height: 840 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.addInitScript(() => localStorage.setItem('oxlyc.canvas-pet.v1', 'true'))
  await page.route('**/image/*.png', route => route.fulfill({
    path: path.resolve('resources/onboarding-demo', route.request().url().endsWith('/0.png') ? 'shot-2.jpg' : 'shot-3.jpg'),
    contentType: 'image/jpeg',
  }))
  await page.goto(base)
  const pet = page.locator('[data-canvas-pet]')
  await page.locator('[data-viewport-ready="true"]').waitFor()
  await pet.waitFor()
  await page.waitForFunction(() => window.petTest.snapshot().nodes.every(n => n.meta.imageWidth && n.meta.imageHeight))
  const snapshot = () => page.evaluate(() => window.petTest.snapshot())
  const before = await snapshot()
  const canvas = await page.locator('.workbench-generation__canvas').boundingBox()
  const drop = async (x, y) => {
    const box = await pet.boundingBox()
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    await page.mouse.move(canvas.x + x, canvas.y + y, { steps: 8 })
    await page.mouse.up()
  }

  // The pinned editors and reference buttons now fill the gap between
  // the two cards at the bottom. Drop to their right, before the tray.
  const lastCard = await page.locator('[data-node-id="shot-1"].generation-canvas-v2-node').boundingBox()
  const bottomX = lastCard.x + lastCard.width - canvas.x + 148
  // Unobstructed screen edges between the real toolbars, away from node grips.
  for (const [edge, x, y, pose] of [
    ['left', 50, 405, 'reach'], ['right', canvas.width - 50, 405, 'peek'],
    ['top', 340, 50, 'stretch'], ['bottom', bottomX, canvas.height - 50, 'land'],
  ]) {
    await drop(x, y)
    await page.locator(`[data-pet-rim="${edge}"][data-pet-pose="${pose}"]`).waitFor()
    await page.waitForTimeout(290) // Let the illustrated pose reach the rim.
    const box = await pet.boundingBox()
    assert.ok(Math.hypot(box.x + box.width / 2 - canvas.x - x, box.y + box.height / 2 - canvas.y - y) < 22,
      'The drag target stays within reach, even when the illustration leans out')
    await page.screenshot({ path: path.join(output, edge + '.png') })
    assert.deepEqual(await snapshot(), before)
  }

  await pet.dblclick()
  await page.locator('[data-pet-chat] textarea').waitFor()
  assert.equal(await pet.getAttribute('data-pet-rim'), null, 'Chat interrupts edge play')
  await page.getByRole('button', { name: '收起助手' }).click()
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await drop(50, 405)
  await page.waitForTimeout(1000) // Past the landing and first beat of the normal sequence.
  assert.equal(await pet.getAttribute('data-pet-rim'), null)
  assert.deepEqual(await snapshot(), before)
  assert.deepEqual(await page.evaluate(() => {
    const { generated, cancelled, requests } = window.petTest
    return [generated, cancelled, requests.length]
  }), [0, 0, 0])
  console.log('PASS four physical canvas edges, chat interruption, reduced motion and unchanged graph')
})
