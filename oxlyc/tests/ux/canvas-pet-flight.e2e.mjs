// node tests/ux/canvas-pet-flight.e2e.mjs
import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-pet.fixture.tsx', 'canvas-pet-flight', async (page, { base, output }) => {
  page.setDefaultTimeout(9000)
  await page.setViewportSize({ width: 1500, height: 1000 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.route(/\/(?:image|thumbnail)\/\d\.png$/, route => route.fulfill({
    path: path.resolve('resources/onboarding-demo', 'shot-3.jpg'), contentType: 'image/jpeg',
  }))
  await page.addInitScript(() => {
    localStorage.setItem('oxlyc.canvas-pet.v1', 'true')
    localStorage.setItem('oxlyc.canvas-pet.scale.v1', new URLSearchParams(location.search).get('scale'))
    localStorage.setItem('oxlyc:canvas:composer-pinned', 'false')
  })
  const pet = page.locator('[data-canvas-pet]')
  const shot = page.locator('.generation-canvas-v2-node[data-node-id="shot-1"]')
  for (const [scale, side] of [[3, -1], [1, 1]]) {
    await page.goto(base + '?handoff&scale=' + scale)
    await page.locator('[data-viewport-ready="true"]').waitFor()
    await shot.locator('img[src$="/thumbnail/1.png"]').first().evaluate(el => el.decode())
    await pet.press('ArrowLeft')
    await page.locator('[data-canvas-pet][data-pet-pose="idle"]').waitFor()
    if (scale === 1) {
      await page.emulateMedia({ reducedMotion: 'reduce' })
      const initial = await pet.boundingBox()
      const stage = await page.locator('[data-pet-layer]').boundingBox()
      await page.mouse.move(initial.x + initial.width / 2, initial.y + initial.height / 2)
      await page.mouse.down()
      await page.mouse.move(stage.x + 65, stage.y + 54, { steps: 9 })
      await page.mouse.up()
      await page.emulateMedia({ reducedMotion: 'no-preference' })
      await page.locator('[data-canvas-pet][data-pet-pose="idle"]').waitFor()
    }
    const card = await shot.boundingBox()
    const actor = await pet.boundingBox()
    assert.equal(actor.width, 98 * scale)
    const x = Math.round(actor.x + actor.width * (.5 + side * .21))
    const y = Math.round(actor.y + actor.height * .66)
    await page.mouse.move(card.x + card.width / 2, card.y + card.height / 2)
    await page.mouse.down()
    await page.mouse.move(x, y, { steps: 14 })
    await pet.locator('[data-pet-palms]').waitFor()
    if (scale === 1) await pet.locator('.pet-incoming[data-below]').waitFor()
    assert.ok(await pet.locator('.pet-incoming').evaluate(el => {
      const box = el.getBoundingClientRect(), stage = el.closest('[data-pet-layer]').getBoundingClientRect()
      return box.left >= stage.left && box.right <= stage.right && box.top >= stage.top && box.bottom <= stage.bottom
    }), 'The invitation stays inside the visible canvas even near a corner')
    assert.equal(await pet.evaluate(el => getComputedStyle(el, '::before').outlineStyle), 'none')
    assert.equal(await pet.locator('[data-pet-palms]').evaluate(el => getComputedStyle(el).pointerEvents), 'none')
    const photo = name => page.screenshot({ path: path.join(output, name + '-' + scale + '.png'), clip: {
      x: Math.max(0, actor.x - 32), y: Math.max(0, actor.y - 52), width: actor.width + 64, height: actor.height + 70,
    } })
    await page.waitForTimeout(190)
    await photo('ready')
    // Sample real CSS transforms at the three key moments, independent of the frame rate.
    await pet.evaluate(actor => {
      window.flightSample = new Promise(resolve => {
        const observer = new MutationObserver(() => {
          const print = actor.querySelector('[data-pet-flight]')
          const anim = print?.getAnimations().find(a => a.animationName === 'pet-print-arrival')
          if (!anim) return
          observer.disconnect()
          const duration = anim.effect.getComputedTiming().duration
          const sample = t => {
            anim.currentTime = duration * t
            const box = print.getBoundingClientRect()
            return [box.x + box.width / 2, box.y + box.height / 2]
          }
          const points = [0, .41, 1].map(sample)
          anim.currentTime = 0
          anim.play()
          resolve({ points, wings: print.querySelectorAll('.pet-print-wing').length, id: print.dataset.petHeld })
        })
        observer.observe(actor, { childList: true, subtree: true, attributes: true })
        setTimeout(() => { observer.disconnect(); resolve(null) }, 2000)
      })
    })
    await page.mouse.up()
    const sample = await page.evaluate(() => window.flightSample)
    assert.ok(sample, 'A real drop should start a flight')
    const [start, arc, end] = sample.points
    assert.equal(sample.id, 'shot-1')
    assert.equal(sample.wings, 2)
    await page.waitForTimeout(100)
    await photo('flight')
    assert.ok(Math.hypot(start[0] - x, start[1] - y) < 2, 'Starts at the release point')
    assert.ok((arc[0] - end[0]) * side > .15 * actor.width && arc[1] < end[1], 'Arcs in from the correct side')
    assert.ok(Math.abs(end[0] - actor.x - actor.width * 155 / 308) < 2 &&
      Math.abs(end[1] - actor.y - actor.height * 183.5 / 308) < 2, 'Lands inside the illustrated card')
    await pet.locator('[data-pet-flight]').waitFor({ state: 'detached' })
    await pet.locator('[data-pet-held="shot-1"]').waitFor()
    assert.equal(await pet.locator('[data-pet-palms], .pet-print-wings').count(), 0)
    await photo('received')
  }
  console.log('PASS hand cue, edge placement, left and right flight, landing and cleanup at 1x and 3x')
})
