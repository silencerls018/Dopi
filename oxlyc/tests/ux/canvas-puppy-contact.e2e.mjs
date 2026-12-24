// node tests/ux/canvas-puppy-contact.e2e.mjs
/* global document, window, DOMPoint */
import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-pet.fixture.tsx', 'canvas-puppy-contact', async (page, { base, output }) => {
  await page.setViewportSize({ width: 1440, height: 960 })
  page.setDefaultTimeout(10000)
  await page.addInitScript(() => {
    localStorage.setItem('oxlyc.canvas-pet.v1', 'true')
    localStorage.setItem('oxlyc.canvas-pet.scale.v1', new URL(window.location.href).searchParams.get('scale'))
    Math.random = () => .45 // Call for a greeting, then finish the shuffled set.
  })
  const actor = page.locator('[data-canvas-pet]')
  const puppy = page.locator('button[data-puppy]')
  const snapshot = () => page.evaluate(() => window.petTest.snapshot())

  for (const [size, still] of [[1, false], [3, false], [1, true]]) {
    await page.emulateMedia({ reducedMotion: still ? 'reduce' : 'no-preference' })
    await page.goto(base + '?scale=' + size)
    await puppy.waitFor()
    await page.waitForFunction(() => window.petTest.snapshot().nodes.every(n => n.meta.imageWidth && n.meta.imageHeight))
    const before = await snapshot()
    const box = await actor.boundingBox()
    assert.equal(box.width, 98 * size)
    if (size > 1) {
      // Meet on the other side via a real drag. Xiaobai stays at normal size.
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
      await page.mouse.down()
      await page.mouse.move(454, 744, { steps: 12 })
      await page.mouse.up()
    }
    const seen = new Set()
    for (let i = 0; i < 3; i++) {
      await actor.click({ button: 'right' })
      await page.locator('.pet-actions [data-pet-action=summon]').click()
      await page.mouse.move(90, 120)
      await page.locator('.puppy-partner').waitFor()
      const beat = await puppy.getAttribute('data-pose')
      assert.equal(await actor.getAttribute('data-puppy-beat'), beat)
      assert.equal(await puppy.getAttribute('data-leftward'), String(size > 1))
      assert.equal(await puppy.locator('.puppy-cushions').count(), size > 1 ? 1 : 0)
      seen.add(beat)
      const checks = await page.evaluate(({ beat, still }) => {
        const partner = document.querySelector('.puppy-partner')
        const dog = document.querySelector('button[data-puppy] .pup-art')
        const moves = [partner, dog].flatMap(el => el.getAnimations({ subtree: true }))
        if (still && moves.length) throw Error('Motion active under reduced motion')
        // Probe the actual painted palm / nose inside all CSS transforms.
        const target = partner.querySelector(beat === 'boop' ? '.puppy-knees' : '.puppy-reach')
        const mark = document.createElement('span')
        const [x, y] = { stroke: [558, 372], five: [575, 936 - 627], boop: [1148 - 600, 887 - 627] }[beat]
        mark.style.cssText = 'position:absolute;left:' + x * .15 + 'px;top:' + y * .15 + 'px'
        target.appendChild(mark)
        const sample = fraction => {
          for (const move of moves) {
            move.pause()
            move.currentTime = move.effect.getTiming().duration * fraction
          }
          const p = mark.getBoundingClientRect()
          const joint = dog.querySelector(beat === 'five' ? '.pup-high-five' : '.pup-head')
          const local = { stroke: [30, 14], five: [0, 25], boop: [7, 27] }[beat]
          const q = new DOMPoint(...local).matrixTransform(joint.getScreenCTM())
          return Math.hypot(p.x - q.x, p.y - q.y)
        }
        const distances = (beat === 'stroke' ? [.32, .82] : beat === 'five' ? [.32, .72] : [.46]).map(sample)
        mark.remove()
        return distances
      }, { beat, still })
      console.log({ size, still, beat, checks })
      // The paw's centre sits one pad radius away from her palm.
      assert.ok(checks.every(d => d <= (beat === 'five' ? 7 : 5)), 'Contact missed: ' + beat + ' ' + checks)
      const b = await actor.boundingBox(), p = await puppy.boundingBox()
      await page.screenshot({ path: path.join(output, [size, still, beat].join('-') + '.png'),
        clip: { x: Math.min(b.x, p.x) - 8, y: b.y - 10, width: b.width + 92, height: b.height + 26 } })
      await page.locator('button[data-puppy-game=rest]').waitFor()
      assert.equal(await puppy.locator('.puppy-cushions').count(), 0)
    }
    assert.deepEqual(seen, new Set(['stroke', 'five', 'boop']))
    assert.deepEqual(await snapshot(), before)
    assert.equal(await page.evaluate(() => window.petTest.requests.length), 0)
  }
  console.log('PASS contact, both directions, three gestures, scale and reduced motion')
}, { deviceScaleFactor: 2 })
