import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-pet.fixture.tsx', 'canvas-pet-sessions', async (page, { base }) => {
  await page.clock.install()
  await page.setViewportSize({ width: 1360, height: 840 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.addInitScript(() => { localStorage.setItem('oxlyc.canvas-pet.v1','true'); Math.random = () => location.search ? .1 : .8 })
  await page.route('**/image/*.png', route => route.fulfill({
    path: path.resolve('resources/onboarding-demo', route.request().url().endsWith('/0.png') ? 'shot-2.jpg' : 'shot-3.jpg'),
    contentType: 'image/jpeg',
  }))
  await page.goto(base)
  await page.waitForFunction(() => window.petTest?.snapshot().nodes.every(n => n.meta.imageWidth && n.meta.imageHeight))
  const actor = page.locator('[data-canvas-pet]')
  await actor.waitFor()
  const session = () => actor.getAttribute('data-pet-session')
  const chat = page.locator('[data-pet-chat] textarea')
  const graph = () => page.evaluate(() => window.petTest.snapshot())
  const first = await graph()
  await page.locator('[data-pet-game]').waitFor({ timeout: 17000 })
  const chosen = await session()
  assert.ok(chosen)
  await actor.click()
  await page.waitForTimeout(540)
  assert.equal(await session(), chosen)
  assert.equal(await actor.getAttribute('data-pet-game'), chosen)
  assert.equal(await chat.count(), 0)
  await page.mouse.move(100, 120)
  await page.mouse.wheel(0, 12)
  await page.waitForTimeout(650)
  await page.evaluate(() => { window.petTest.start('shot-0'); window.petTest.finishNode('shot-0') })
  await page.waitForTimeout(1100)
  assert.equal(await session(), chosen)
  assert.equal(await actor.getAttribute('data-pet-game'), chosen)
  // A prank between rounds can borrow the stage, but never replace the interest.
  await actor.evaluate(el => {
    window.changedInterest = false
    const old = el.dataset.petSession
    new MutationObserver(() => {
      if (el.dataset.petTrick) window.sawPrank = true
      if (el.dataset.petSession !== old || el.dataset.petVisiting) window.changedInterest = true
    }).observe(el, { attributes: true })
  })
  for (let i = 0; i < 8; i++) {
    await page.clock.runFor(37000)
    assert.equal(await session(), chosen)
    assert.equal(await page.evaluate(() => window.changedInterest), false)
  }
  assert.equal(await page.evaluate(() => window.sawPrank), true)
  await page.mouse.move(130, 120)
  await page.clock.fastForward(290000)
  for (let i = 0; i < 30 && await session() === chosen; i++) await page.clock.fastForward(4000)
  assert.notEqual(await session(), chosen)
  // A different card must be accepted while the pet is gripping an edge.
  await page.goto(base + '?bite')
  await page.waitForFunction(() => window.petTest.snapshot().nodes.every(n => n.meta.imageWidth && n.meta.imageHeight))
  const grip = page.locator('[data-pet-grip]')
  await grip.waitFor({ timeout: 19000 })
  const source = (await grip.getAttribute('data-pet-grip')) === 'shot-0' ? 'shot-1' : 'shot-0'
  const before = await graph()
  const node = await page.locator('.generation-canvas-v2-node[data-node-id="' + source + '"]').boundingBox()
  const pet = await actor.boundingBox()
  await page.mouse.move(node.x + node.width / 2, node.y + node.height / 2)
  await page.mouse.down()
  await page.mouse.move(pet.x + pet.width / 2, pet.y + pet.height / 2, { steps: 10 })
  await page.locator('[data-offered]').waitFor({ timeout: 4000 })
  await page.mouse.up()
  await chat.waitFor({ timeout: 5000 })
  assert.equal(await session(), null)
  await actor.locator('[data-pet-held="' + source + '"]').waitFor({ timeout: 5000 })
  assert.deepEqual((await graph()).nodes.map(n => n.position), before.nodes.map(n => n.position))
  assert.deepEqual((await graph()).edges, first.edges)
  assert.deepEqual(await page.evaluate(() => [window.petTest.requests.length, window.petTest.generated]), [0, 0])
  console.log('PASS single click, wheel and result continuity, five-minute minimum, expiry and handoff while biting')
})
