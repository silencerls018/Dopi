// node tests/ux/canvas-pet-dash.e2e.mjs
import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-pet.fixture.tsx', 'canvas-pet-dash', async (page, { base, output }) => {
  page.setDefaultTimeout(8500)
  await page.clock.install()
  await page.setViewportSize({ width: 1360, height: 840 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.addInitScript(() => {
    localStorage.setItem('oxlyc.canvas-pet.v1', 'true')
    // Keep the initial garden activity repeatable until the chosen sprint.
    Math.random = () => .81
  })
  await page.route('**/image/*.png', route => route.fulfill({
    path: path.resolve('resources/onboarding-demo', route.request().url().endsWith('/0.png') ? 'shot-2.jpg' : 'shot-3.jpg'),
    contentType: 'image/jpeg',
  }))
  const pet = page.locator('[data-canvas-pet]')
  const capture = name => page.screenshot({ path: path.join(output, name + '.png') })
  const graph = () => page.evaluate(() => window.petTest.snapshot())
  const open = async () => {
    await page.goto(base)
    await page.waitForFunction(() => window.petTest.snapshot().nodes.every(n => n.meta.imageWidth && n.meta.imageHeight))
    await pet.waitFor()
    return graph()
  }
  const drop = async (x, y) => {
    const start = await pet.boundingBox()
    await page.mouse.move(start.x + 49, start.y + 49)
    await page.mouse.down()
    await page.mouse.move(x, y, { steps: 7 })
    await page.mouse.up()
    await page.mouse.move(80, 122)
  }
  for (const [story, roll, x, y, tears] of [
    // The .13 stride travels 175px horizontally. It must hit x=1305
    // during the sprint, before the separate walk to peek over the rim.
    ['bonk', .43, 1140, 266, 'cry'], ['tumble', .13, 1150, 250, 'sniff'],
  ]) {
    const before = await open()
    await drop(x, y)
    await page.locator('[data-pet-pose="idle"]').waitFor()
    // Drive a repeatable stride into a real padded card or the right rim.
    await page.evaluate(r => { Math.random = () => r }, roll)
    await page.clock.fastForward(4400)
    await page.locator('.pet-trail').waitFor()
    await pet.locator('.pet-walk[data-pet-rig="ready"]').waitFor()
    assert.ok(await pet.evaluate(el => getComputedStyle(el).pointerEvents !== 'none'))
    await page.waitForTimeout(260)
    await capture('sprint-' + story)
    await page.locator(`[data-pet-story="${story}"] [data-pet-tears="${tears}"]`).waitFor()
    await page.waitForTimeout(240)
    await capture(story)
    assert.equal(await pet.getAttribute('data-carrying'), null)
    await pet.click()
    await page.locator('[data-pet-story="comfort"]').waitFor()
    assert.equal(await page.locator('[data-pet-tears]').count(), 0)
    assert.deepEqual(await graph(), before)
  }
  const before = await open()
  await drop(128, 156)
  const start = await pet.boundingBox()
  await pet.press('Home')
  await page.locator('.pet-trail').waitFor()
  const halfway = await pet.boundingBox()
  assert.ok(Math.abs(start.x - halfway.x) < 240, 'No snap across the board on the first frame')
  await page.waitForTimeout(230)
  const running = await pet.boundingBox()
  await page.mouse.move(running.x + 49, running.y + 52)
  await page.mouse.down()
  await page.mouse.move(105, 270, { steps: 5 })
  await page.locator('[data-carrying="true"]').waitFor()
  assert.equal(await page.locator('.pet-trail').count(), 0, 'Picking her up interrupts a sprint')
  await page.mouse.up()
  await pet.press('Home')
  await page.locator('[data-pet-pose="flower"]').waitFor()
  assert.ok((await pet.boundingBox()).x - start.x > 800)
  assert.deepEqual(await graph(), before)
  console.log('PASS visible dash, node and edge reactions, comfort and a long return home')
})
