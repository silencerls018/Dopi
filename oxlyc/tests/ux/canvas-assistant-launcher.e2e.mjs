/* global localStorage, window */
import assert from 'node:assert/strict'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-pet.fixture.tsx', 'canvas-assistant-launcher', async (page, { base }) => {
  page.setDefaultTimeout(8000)
  await page.addInitScript(() => localStorage.setItem('oxlyc.canvas-pet.v1', 'false'))
  await page.goto(base)
  const area = page.locator('.workbench-generation')
  const button = area.locator('.generation-canvas-v2-assistant__launcher')
  const preview = area.locator('.workbench-generation__drop')
  const grip = area.locator('[data-assistant-grip]')
  const collapse = area.getByRole('button', { name: '收起助手' })
  const key = 'dopi.canvas.assistant-placement.v1'
  const read = () => page.evaluate(k => JSON.parse(localStorage.getItem(k)), key)
  const near = (a, b) => assert.ok(Math.abs(a - b) <= 2, a + ' should be close to ' + b)
  async function checkButton(x, y) {
    await button.waitFor()
    const b = await button.boundingBox()
    near(b.x, x)
    near(b.y, y)
    assert.equal(await preview.count(), 0)
    assert.equal(await grip.count(), 0)
    return b
  }
  async function grabButton() {
    const b = await button.boundingBox()
    await page.mouse.move(b.x + 19, b.y + 12)
    await page.mouse.down()
  }

  await button.waitFor()
  await grabButton()
  await page.mouse.move(379, 252, { steps: 10 })
  await checkButton(360, 240)
  assert.equal(await read(), null, 'No storage writes during a drag')
  await page.mouse.up()
  const original = await checkButton(360, 240)
  const saved = await read()
  assert.equal(saved.dock, 'right')
  await grabButton()
  await page.mouse.move(26, 37, { steps: 5 })
  await checkButton(7, 25)
  await button.dispatchEvent('pointercancel', { pointerId: 1, isPrimary: true })
  await page.mouse.up()
  await checkButton(360, 240)
  assert.deepEqual(await read(), saved)

  // Small pointer jitter still counts as a click. Only the expanded chat has a drop preview.
  await grabButton()
  await page.mouse.move(original.x + 21, original.y + 13)
  await page.mouse.up()
  await grip.waitFor()
  const g = await grip.boundingBox()
  await page.mouse.move(g.x + 8, g.y + g.height / 2)
  await page.mouse.down()
  await page.mouse.move(10, 280, { steps: 8 })
  await preview.waitFor()
  near((await preview.boundingBox()).x, 0)
  await page.mouse.up()
  assert.equal((await read()).dock, 'left')
  await collapse.click()
  await checkButton(360, 240)
  await page.reload()
  await checkButton(360, 240)

  await button.press('ArrowRight')
  await checkButton(372, 240)
  await grabButton()
  await page.mouse.move(1099, 799, { steps: 8 })
  await page.mouse.up()
  await checkButton(1100 - original.width, 800 - original.height)
  await page.setViewportSize({ width: 740, height: 540 })
  await checkButton(740 - original.width, 540 - original.height)
  await button.click()
  await grip.waitFor()
  assert.equal(await area.getAttribute('data-assistant-dock'), 'left')

  // Old versions stored only a floating chat. Preserve its position and size when moving the icon.
  const legacy = { dock: 'floating', x: 0.2, y: 0.7, width: 340, height: 360 }
  await page.evaluate(([k, value]) => localStorage.setItem(k, JSON.stringify(value)), [key, legacy])
  await page.reload()
  await checkButton((740 - original.width) * legacy.x, (540 - original.height) * legacy.y)
  await grabButton()
  await page.mouse.move(240, 100, { steps: 6 })
  await page.mouse.up()
  const { launcher, ...chat } = await read()
  assert.ok(launcher)
  assert.deepEqual(chat, legacy)
  assert.equal(await page.evaluate(() => window.petTest.requests.length), 0)
  console.log('PASS: independent launcher drag, cancel, click, dock preview, keyboard, reload, resize and legacy placement')
})
