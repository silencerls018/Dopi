// node tests/ux/canvas-pet-chatter.e2e.mjs
import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-pet.fixture.tsx', 'canvas-pet-chatter', async (page, { base, output }) => {
  await page.setViewportSize({ width: 1480, height: 900 })
  await page.clock.install({ time: new Date(2026, 11, 17, 13) })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.addInitScript(() => {
    localStorage.setItem('oxlyc.canvas-pet.v1', 'true')
    Math.random = () => .8
  })
  await page.route('**/image/*.png', route => route.fulfill({
    path: path.resolve('resources/onboarding-demo/shot-2.jpg'), contentType: 'image/jpeg',
  }))
  await page.goto(base)
  await page.mouse.move(50, 80)
  const actor = page.locator('[data-canvas-pet]')
  const snapshot = () => page.evaluate(() => window.petTest.snapshot())
  const waitForRound = async () => {
    await page.locator('[data-pet-game]').waitFor({ timeout: 22000 })
    return actor.getAttribute('data-pet-session')
  }
  const expectAside = async (line, session) => {
    const bubble = actor.locator('[data-pet-line="' + line + '"]')
    // A game ending after a large clock jump gets to speak first. Let its
    // own caption cool down, then inspect the next natural pauses.
    for (let i = 0; i < 78 && !(await bubble.count()); i++) {
      await page.clock.fastForward(1800)
      await page.waitForTimeout(60)
    }
    assert.equal(await bubble.count(), 1, 'expected ' + line + ' during ' + session)
    assert.equal(await actor.getAttribute('data-pet-session'), session)
    assert.equal(await actor.getAttribute('data-pet-game'), session)
    await page.waitForTimeout(320)
    const box = await bubble.boundingBox()
    assert.ok(box && box.height <= 62 && box.width <= 166)
    const pet = await actor.boundingBox()
    await page.screenshot({ path: path.join(output, line + '.png'), clip: {
      x: Math.floor(Math.max(0, Math.min(pet.x, box.x) - 22)), y: Math.floor(Math.max(0, Math.min(pet.y, box.y) - 22)),
      width: Math.ceil(Math.max(pet.x + pet.width, box.x + box.width) - Math.min(pet.x, box.x) + 44),
      height: Math.ceil(Math.max(pet.y + pet.height, box.y + box.height) - Math.min(pet.y, box.y) + 44),
    } })
    console.log(line, await bubble.textContent())
  }

  const session = await waitForRound()
  const before = await snapshot()
  // Advance local time without changing the ongoing game's performance deadline.
  await page.clock.setSystemTime(new Date(2026, 11, 17, 13, 1))
  await expectAside('tease', session)
  await page.clock.setSystemTime(new Date(2026, 11, 17, 23))
  await expectAside('night', session)
  assert.deepEqual(await snapshot(), before)

  // 13 visible cards and an open aisle for the pet.
  await page.evaluate(() => {
    const state = window.petTest.snapshot()
    const sample = state.nodes[0]
    const nodes = Array.from({ length: 13 }, (_, i) => ({
      ...sample, id: 'crowd-' + i, position: { x: 15 + 165 * (i % 5), y: 35 + 165 * Math.floor(i / 5) },
      size: { width: 128, height: 96 }, meta: { ...sample.meta, previewHeight: 96 },
    }))
    window.petTest.restoreArt({ ...state, nodes, edges: [] })
  })
  await page.waitForFunction(() => document.querySelectorAll('.generation-canvas-v2-node[data-node-id]').length === 13)
  await page.waitForTimeout(600)
  const game = await waitForRound()
  const crowded = await snapshot()
  await page.clock.setSystemTime(new Date(2026, 11, 18, 14))
  await expectAside('crowded', game)
  await page.clock.setSystemTime(new Date(2026, 11, 19, 8))
  await expectAside('morning', game)
  assert.deepEqual(await snapshot(), crowded)
  assert.deepEqual(await page.evaluate(() => [window.petTest.requests.length, window.petTest.generated]), [0, 0])
  console.log('PASS daytime, night, crowded and morning asides without interrupting play or changing the canvas')
})
