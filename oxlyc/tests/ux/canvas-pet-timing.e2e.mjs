// node tests/ux/canvas-pet-timing.e2e.mjs
import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-pet.fixture.tsx', 'canvas-pet-timing', async (page, { base }) => {
  page.setDefaultTimeout(8000)
  await page.clock.install()
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.setViewportSize({ width: 1360, height: 840 })
  await page.addInitScript(() => localStorage.setItem('oxlyc.canvas-pet.v1', 'true'))
  await page.route('**/image/*.png', route => route.fulfill({
    path: path.resolve('resources/onboarding-demo', route.request().url().endsWith('/0.png') ? 'shot-2.jpg' : 'shot-3.jpg'),
    contentType: 'image/jpeg',
  }))
  const actor = page.locator('[data-canvas-pet]')
  const snapshot = () => page.evaluate(() => window.petTest.snapshot())
  const pose = () => actor.getAttribute('data-pet-pose')
  const story = () => actor.getAttribute('data-pet-story')
  const open = async () => {
    await page.mouse.move(72, 136)
    await page.goto(base)
    await page.locator('[data-viewport-ready="true"]').waitFor()
    await page.waitForFunction(() => window.petTest.snapshot().nodes.every(n => n.meta.imageWidth && n.meta.imageHeight))
    await actor.waitFor()
    // Pause only after loading. Slow machines must still exercise the same
    // interval between the first click and the competing pointer event.
    await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now() + 200)))
    await page.clock.fastForward(3400)
    await page.locator('[data-pet-pose="idle"]').waitFor()
    const box = await actor.boundingBox()
    return { x: box.x + box.width / 2, y: box.y + box.height / 2, before: await snapshot() }
  }

  const click = await open()
  await page.mouse.click(click.x, click.y)
  await page.mouse.click(click.x, click.y, { button: 'right' })
  await page.clock.runFor(350)
  assert.equal(await page.locator('.pet-actions').isVisible(), true, 'A delayed pat cannot close a newer menu')
  await page.keyboard.press('Escape')

  await page.mouse.click(click.x, click.y)
  await page.mouse.down()
  await page.mouse.move(1110, 500, { steps: 5 })
  assert.equal(await actor.getAttribute('data-carrying'), 'true')
  await page.mouse.up()
  await page.clock.runFor(290)
  assert.equal(await pose(), 'land', 'The older click must not interrupt the 390ms landing')
  assert.equal(await story(), null)

  await actor.click({ button: 'right' })
  await page.locator('[data-pet-action="nap"]').click()
  await page.locator('[data-pet-story="bedtime"]').waitFor()
  for (const ms of [800, 1500, 4200]) await page.clock.fastForward(ms)
  assert.equal(await pose(), 'sleep')
  const sleeping = await actor.boundingBox()
  await page.mouse.click(sleeping.x + sleeping.width / 2, sleeping.y + sleeping.height / 2)
  await page.mouse.click(72, 136)
  await page.clock.runFor(350)
  assert.equal(await pose(), 'sleep')
  await actor.click({ button: 'right' })
  const nap = page.locator('[data-pet-action="nap"]')
  assert.equal(await nap.textContent(), '叫醒她', 'Cancelling a pat must preserve the actual nap as well as its pose')
  await nap.click()
  assert.equal(await story(), 'wake')
  assert.deepEqual(await snapshot(), click.before)

  await page.clock.resume()
  const hover = await open()
  await page.mouse.move(hover.x, hover.y)
  await page.clock.runFor(1900)
  assert.equal(await pose(), 'wink')
  await page.clock.runFor(300)
  assert.equal(await story(), 'shy', 'Hover reaction starts after 2.1 seconds')
  await page.clock.runFor(3100)
  assert.equal(await pose(), 'wink')
  await page.clock.runFor(900)
  assert.equal(await pose(), 'idle', 'A stationary cursor must stop suppressing activity after six seconds')
  await page.clock.fastForward(2600)
  await page.locator('[data-pet-pose="walk"]').waitFor()
  assert.deepEqual(await snapshot(), hover.before)
  assert.deepEqual(await page.evaluate(() => {
    const { requests, generated, cancelled } = window.petTest
    return [requests.length, generated, cancelled]
  }), [0, 0, 0])
  console.log('PASS menu, drag and nap priority over delayed pats, hover onset, cooldown and autonomous recovery')
})
