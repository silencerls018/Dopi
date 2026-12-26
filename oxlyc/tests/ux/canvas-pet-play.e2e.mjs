// node tests/ux/canvas-pet-play.e2e.mjs
import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-pet.fixture.tsx', 'canvas-pet-play', async (page, { base, output }) => {
  await page.clock.install()
  await page.setViewportSize({ width: 1920, height: 1080 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.addInitScript(() => {
    localStorage.setItem('oxlyc.canvas-pet.v1', 'true')
    localStorage.setItem('oxlyc.canvas-pet.scale.v1', '3')
    Math.random = () => .8
  })
  await page.route('**/image/*.png', route => route.fulfill({
    path: path.resolve('resources/onboarding-demo/shot-2.jpg'), contentType: 'image/jpeg',
  }))
  const actor = page.locator('[data-canvas-pet]')
  const snapshot = () => page.evaluate(() => window.petTest.snapshot())
  const chat = page.locator('[data-pet-chat] textarea')
  const scene = () => actor.getAttribute('data-pet-story')
  const game = () => actor.getAttribute('data-pet-game')
  const tap = async (x, y, expected) => {
    const box = await actor.boundingBox()
    assert.ok(box.width > 240)
    await page.mouse.click(box.x + box.width * x, box.y + box.height * y)
    await page.waitForFunction(want => document.querySelector('[data-canvas-pet]').dataset.petStory === want, expected,
      { timeout: 2400 })
    assert.equal(await scene(), expected)
  }
  await page.goto(base)
  await page.waitForFunction(() => window.petTest?.snapshot().nodes.every(n => n.meta.imageWidth && n.meta.imageHeight))
  await actor.waitFor()
  const before = await snapshot()
  await tap(.72, .63, 'highFive')
  await tap(.46, .88, 'toeTap')
  await tap(.5, .26, 'gift')
  assert.equal(await chat.count(), 0)

  await page.mouse.move(80, 95)
  await page.goto(base)
  const flowers = page.locator('[data-pet-game="flowers"] [data-pet-pastime="flowers"]')
  await flowers.waitFor({ timeout: 23000 })
  const direction = await actor.getAttribute('data-left')
  await actor.click()
  await page.locator('[data-pet-game="flowers"][data-pet-pose="reach"]').waitFor({ timeout: 2000 })
  const reply = actor.locator('.pet-aside').filter({ hasText: '你碰过的那朵' })
  await reply.waitFor({ timeout: 5500 })
  assert.equal(await actor.getAttribute('data-left'), direction)
  assert.equal(await game(), 'flowers')
  assert.equal(await chat.count(), 0)
  await page.waitForTimeout(250)
  const box = await actor.boundingBox()
  await page.screenshot({ path: path.join(output, 'bouquet.png'), clip: {
    x: Math.max(0, box.x - 150), y: Math.max(0, box.y - 100), width: box.width + 300, height: box.height + 120,
  } })

  // Observe two breaks. Browser motion follows real time even when
  // the game's timeout clock is accelerated, so let each walk finish.
  await page.mouse.move(80, 95)
  const seen = new Set()
  for (let i = 0; i < 145 && (seen.size < 2 || !await game()); i++) {
    await page.clock.fastForward(2900)
    await page.waitForTimeout(40)
    if (await actor.getAttribute('data-pet-pose') === 'walk') {
      await page.waitForFunction(() => document.querySelector('[data-canvas-pet]').dataset.petPose !== 'walk',
        undefined, { timeout: 16000 })
    }
    const current = await scene()
    if (current && ['frozenDance', 'bunnyEncore', 'wish', 'missedPhoto', 'sleepySketch', 'butterflyPortrait', 'flowerWaltz'].includes(current)) seen.add(current)
    assert.equal(await actor.getAttribute('data-pet-session'), 'flowers')
  }
  assert.equal(seen.size, 2)
  assert.equal(await game(), 'flowers')
  assert.deepEqual((await snapshot()).nodes.map(n => n.position), before.nodes.map(n => n.position))
  assert.deepEqual((await snapshot()).edges, before.edges)
  await actor.dblclick()
  await chat.waitFor({ timeout: 4500 })
  await page.waitForTimeout(400)
  assert.equal(await game(), null)
  assert.equal(await reply.count(), 0)
  assert.deepEqual(await page.evaluate(() => [window.petTest.requests.length, window.petTest.generated]), [0, 0])
  console.log('PASS high-five, shoe tap, gift, joining flowers at 3x, different solo scenes, game continuity, double-click chat')
})
