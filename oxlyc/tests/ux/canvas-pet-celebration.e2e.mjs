// node tests/ux/canvas-pet-celebration.e2e.mjs
/* global window, document, location */
import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-pet.fixture.tsx', 'canvas-pet-celebration', async (page, { base, output }) => {
  await page.setViewportSize({ width: 1360, height: 840 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.addInitScript(() => {
    const large = new URLSearchParams(location.search).has('large')
    localStorage.setItem('oxlyc.canvas-pet.v1', 'true')
    localStorage.setItem('oxlyc:canvas:composer-pinned', 'false')
    localStorage.setItem('oxlyc.canvas-pet.scale.v1', large ? '3' : '1')
    localStorage.setItem('oxlyc.canvas-puppy-caged.v1', String(large))
  })
  await page.route('**/image/*.png', route => route.fulfill({
    path: path.resolve('resources/onboarding-demo', route.request().url().endsWith('/0.png') ? 'shot-2.jpg' : 'shot-3.jpg'),
    contentType: 'image/jpeg',
  }))
  const actor = page.locator('[data-canvas-pet]')
  const dance = page.locator('[data-pet-celebrating="shot-1"]')
  const puppy = page.locator('[data-puppy-game="dance"]')
  const snapshot = () => page.evaluate(() => window.petTest.snapshot())
  const ready = async (query = '') => {
    await page.goto(base + query)
    await actor.waitFor()
    await page.waitForFunction(() => window.petTest.snapshot().nodes.every(n => n.meta.imageWidth && n.meta.imageHeight))
    assert.equal(await dance.count(), 0, 'Restoring old images must not start a dance')
  }
  const finish = async kind => {
    await page.mouse.move(80, 120)
    await page.evaluate(type => {
      window.petTest.start('shot-1', type)
      window.petTest.finishNode('shot-1')
    }, kind)
    await dance.waitFor({ timeout: 12000 })
  }

  await ready()
  await page.locator('[data-puppy-chain]').click()
  await finish('image')
  const before = await snapshot()
  await page.waitForFunction(() =>
    !!document.querySelector('[data-pet-celebrating][data-pet-pose="cheer"]') &&
    !!document.querySelector('[data-puppy-game="dance"][data-pose="jump"]'), undefined, { timeout: 5000 })
  await page.screenshot({ path: path.join(output, 'duet.png') })
  await dance.waitFor({ state: 'detached' })
  assert.equal(await puppy.count(), 0)
  assert.deepEqual(await snapshot(), before, 'The dance leaves nodes, camera, selection and history intact')

  await ready('?large')
  await finish('audio')
  assert.equal(await puppy.count(), 0)
  assert.equal(await page.locator('[data-puppy-cage]').count(), 1)
  const { x, y, width, height } = await actor.boundingBox()
  assert.equal(width, 294, 'The dance respects the 3× setting')
  await page.mouse.move(x + width / 2, y + height / 2)
  await page.mouse.down()
  await page.mouse.move(80, 210, { steps: 7 })
  await page.locator('[data-carrying]').waitFor({ timeout: 3000 })
  assert.equal(await dance.count(), 0)
  await page.mouse.up()
  console.log('PASS shared jump, unchanged graph, caged dog, 3× audio celebration and drag interruption')
})
