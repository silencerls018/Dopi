// Real wall time and real editor focus. Do not jump past the initial walk.
import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-pet.fixture.tsx', 'canvas-pet-autoplay', async (page, { base, output }) => {
  await page.setViewportSize({ width: 1360, height: 840 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.addInitScript(() => { localStorage.setItem('oxlyc.canvas-pet.v1', 'true'); Math.random = () => .1 })
  await page.route('**/image/*.png', route => route.fulfill({
    path: path.resolve('resources/onboarding-demo', route.request().url().endsWith('/0.png') ? 'shot-2.jpg' : 'shot-3.jpg'),
    contentType: 'image/jpeg',
  }))
  await page.goto(base)
  await page.waitForFunction(() => window.petTest?.snapshot().nodes.every(n => n.meta.imageWidth && n.meta.imageHeight))
  const actor = page.locator('[data-canvas-pet]')
  await actor.waitFor()
  // Clicking the pinned composer lazily mounts its rich text editor.
  const card = await page.locator('.generation-canvas-v2-node[data-node-id="shot-0"]').boundingBox()
  await page.mouse.click(card.x + 58, card.y + card.height + 38)
  const editor = page.locator('.ProseMirror:focus')
  await editor.waitFor({ timeout: 5000 })
  const graph = () => page.evaluate(() => window.petTest.snapshot())
  const before = await graph()
  await actor.evaluate(el => {
    const start = performance.now()
    const log = window.playLog = []
    const sample = () => {
      const { petGame, petPose, petStory, petGrip, petTrick } = el.dataset
      const kind = petGame || petGrip || petTrick || petStory || petPose
      if (kind !== log.at(-1)?.kind) log.push({ kind, time: Math.round(performance.now() - start) })
    }
    new MutationObserver(sample).observe(el, { attributes: true, attributeFilter:
      ['data-pet-game', 'data-pet-pose', 'data-pet-grip', 'data-pet-story', 'data-pet-trick'] })
    sample()
  })
  const seen = new Set()
  const start = Date.now()
  let clicked = false
  while (Date.now() - start < 57000) {
    const elapsed = Date.now() - start
    await page.mouse.move(110 + Math.sin(elapsed / 1000) * 40, 140)
    const state = await actor.evaluate(el => ({ ...el.dataset }))
    if (seen.size) assert.equal(state.petSession, 'nibble')
    if (state.petGrip && !clicked) {
      assert.equal(state.petGrip, 'shot-1', 'Avoid the prompt being edited')
      assert.equal(await editor.count(), 1)
      await page.keyboard.type('flower')
      await page.mouse.click(96, 132)
      await page.waitForTimeout(290)
      assert.equal(await actor.getAttribute('data-pet-grip'), state.petGrip)
      clicked = true
    }
    if (state.petSnack && !seen.has(state.petSnack)) {
      seen.add(state.petSnack)
      console.log(elapsed, state.petSnack)
      await page.screenshot({ path: path.join(output, state.petSnack + '.png') })
    }
    await page.waitForTimeout(190)
  }
  const trace = await page.evaluate(() => window.playLog)
  console.log(trace.map(t => t.kind + '@' + t.time).join(' '))
  assert.ok(trace.find(t => t.kind === 'shot-1')?.time < 19000)
  assert.ok(clicked && seen.size >= 2, 'A calm activity contains different bites')
  assert.ok(!trace.some(t => t.kind === 'toyChest'))
  const after = await graph()
  assert.deepEqual(after.nodes.map(n => n.position), before.nodes.map(n => n.position))
  assert.deepEqual(after.edges, before.edges)
  assert.deepEqual(await page.evaluate(() => [window.petTest.requests.length, window.petTest.generated]), [0, 0])
  console.log('PASS early bite, focused editor, continuous mouse movement, ordinary canvas clicks, multiple rounds of one activity')
})
