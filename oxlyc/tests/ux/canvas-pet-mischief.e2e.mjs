// node tests/ux/canvas-pet-mischief.e2e.mjs
import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-pet.fixture.tsx', 'canvas-pet-mischief', async (page, { base, output }) => {
  page.setDefaultTimeout(12000)
  await page.clock.install()
  await page.setViewportSize({ width: 1360, height: 840 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.addInitScript(() => {
    localStorage.setItem('oxlyc.canvas-pet.v1', 'true')
    const taste = new URL(location.href).searchParams.get('taste')
    if (taste) Math.random = () => Number(taste)
  })
  await page.route('**/image/*.png', route => route.fulfill({
    path: path.resolve('resources/onboarding-demo', route.request().url().endsWith('/0.png') ? 'shot-2.jpg' : 'shot-3.jpg'),
    contentType: 'image/jpeg',
  }))
  const graph = () => page.evaluate(() => window.petTest.snapshot())
  const cards = page.locator('.generation-canvas-v2-node[data-node-id]')
  const styles = () => cards.evaluateAll(els => els.map(el => {
    const css = getComputedStyle(el)
    return [css.transform, css.clipPath]
  }))
  const toss = page.locator('[data-pet-toss]')
  const drawings = page.locator('[data-pet-prank]')
  const glass = page.locator('.pet-toss__glass')
  const checkImpact = async () => {
    await page.locator('[data-pet-stuck]').waitFor()
    const [board, frame, toy, cracks] = await Promise.all([
      page.locator('[data-pet-layer]').boundingBox(), toss.boundingBox(),
      toss.locator('.pet-toss__toy').boundingBox(), glass.boundingBox(),
    ])
    assert.ok(frame.width >= .5 * Math.min(board.width, board.height), 'The landed toy stays large')
    assert.deepEqual(cracks, frame, 'Cracks stay centred on the impact')
    assert.ok(toy.x >= board.x && toy.y >= board.y && toy.x + toy.width <= board.x + board.width &&
      toy.y + toy.height <= board.y + board.height, 'The entire rotated toy fits on the canvas')
    assert.ok(await glass.evaluate(el => getComputedStyle(el).clipPath === 'none' &&
      el.getBBox().width > el.viewBox.baseVal.width * 2), 'Cracks spread beyond the toy')
    assert.ok(await toss.evaluate(el => !el.getAnimations({ subtree: true }).length &&
      [...el.querySelectorAll('*')].every(child => getComputedStyle(child).pointerEvents === 'none')),
      'No animation or hit targets remain on the glass')
  }
  const actor = page.locator('[data-canvas-pet]')
  const capture = name => page.screenshot({ path: path.join(output, name + '.png') })
  const begin = async (roll, taste = '', hoverCard = false) => {
    await page.goto(base + '?taste=' + taste)
    await page.waitForFunction(() => window.petTest.snapshot().nodes.every(n => n.meta.imageWidth && n.meta.imageHeight))
    await actor.waitFor()
    if (hoverCard) await cards.last().hover()
    else await page.mouse.move(100, 130)
    await page.evaluate(r => { Math.random = () => r }, roll)
    await page.clock.fastForward(4500)
    await page.locator('[data-pet-pose="idle"]').waitFor()
    await page.waitForTimeout(480)
    assert.equal(await actor.getAttribute('data-pet-trick'), null)
    const before = { graph: await graph(), styles: await styles(), box: await cards.first().boundingBox() }
    await page.clock.fastForward(91000)
    return before
  }
  for (const [trick, roll, snack, taste] of [
    ['toss', .56], ['push', .9], ['kick', .74],
    ['nibble', .46, 'sneak', .1], ['nibble', .45, 'crunch', .3],
    ['nibble', .43, 'gulp', .6], ['nibble', .42, 'heart', .8],
  ]) {
    const before = await begin(roll, taste)
    await page.locator(`[data-pet-trick="${trick}"]`).waitFor()
    if (trick === 'toss') {
      await toss.waitFor()
      await page.waitForTimeout(925)
      assert.equal(await toss.count(), 1)
      await checkImpact()
      assert.ok(await toss.evaluate(el => {
        const box = el.getBoundingClientRect()
        const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
        return hit?.closest('[data-node-id]')?.getAttribute('data-node-id') === 'shot-1' && el.tabIndex < 0
      }), 'The covered node is the hit target even before the toy disappears')
      assert.deepEqual(await styles(), before.styles)
    } else if (trick === 'nibble') {
      assert.equal(await actor.getAttribute('data-pet-snack'), snack)
      await page.locator('.pet-crumbs i').first().waitFor()
      await page.waitForTimeout(1050)
      const now = await styles()
      assert.equal(now.filter(([, mask]) => mask !== 'none').length, 1)
      assert.deepEqual(now.map(s => s[0]), before.styles.map(s => s[0]))
    } else {
      await drawings.waitFor()
      await page.waitForTimeout(1150)
      assert.equal(await drawings.getAttribute('data-level'), 'small')
      assert.equal(await drawings.getAttribute('data-pet-prank'), 'doodle')
      assert.deepEqual(await styles(), before.styles, 'The originals keep their exact hit areas underneath the copies')
      assert.ok(await cards.evaluateAll(els => els.every(el => getComputedStyle(el).opacity === '0')))
    }
    if (trick !== 'toss') assert.equal(await toss.count(), 0, 'Node tricks never throw a toy')
    await capture(snack ?? trick)
    assert.deepEqual(await graph(), before.graph)
    const grip = await actor.getAttribute('data-pet-grip')
    await page.mouse.down({ button: 'middle' })
    await toss.waitFor({ state: 'detached' })
    assert.equal(await drawings.count(), 0)
    assert.deepEqual(await styles(), before.styles, 'Restore before the first pan delta')
    await page.mouse.move(145, 150, { steps: 4 })
    await page.mouse.up({ button: 'middle' })
    if (!snack) await page.locator('[data-pet-trick]').waitFor({ state: 'detached' })
    await page.waitForFunction(x =>
      document.querySelector('.generation-canvas-v2-node[data-node-id]').getBoundingClientRect().left > x + 10, before.box.x)
    // The viewport commit can land before or after the frame we measure.
    // The user's pan is the only allowed change to this snapshot.
    const afterPan = await graph()
    assert.deepEqual(afterPan, { ...before.graph, canvasOffset: afterPan.canvasOffset }, 'The graph, history and selection survive')
    if (snack) {
      assert.ok(grip)
      assert.equal(await actor.getAttribute('data-pet-grip'), grip, 'Panning clears the mask but keeps the grip')
      // Observe every closure, including those rendered while runFor is
      // advancing the clock. Polling a 152ms pose can miss the whole finale.
      await actor.evaluate(el => {
        const bites = window.flurryGrips = []
        let last
        const observer = new MutationObserver(() => {
          const burst = el.querySelector('[data-flurry="true"][data-gnaw="chomp"] ~ .pet-crumbs')
          if (burst && burst !== last) bites.push(el.dataset.petGrip)
          last = burst
          if (!el.dataset.petGrip) observer.disconnect()
        })
        observer.observe(el, { childList: true, subtree: true, attributeFilter: ['data-pet-grip', 'data-gnaw'] })
      })
      const card = page.locator(`.generation-canvas-v2-node[data-node-id="${grip}"]`)
      const panned = await card.boundingBox()
      await page.mouse.wheel(0, 50)
      await page.waitForFunction(({ id, y }) =>
        document.querySelector(`.generation-canvas-v2-node[data-node-id="${id}"]`).getBoundingClientRect().y < y - 10,
      { id: grip, y: panned.y })
      assert.equal(await actor.getAttribute('data-pet-grip'), grip, 'Scrolling keeps the same card')
      await page.keyboard.down('Control')
      await page.mouse.wheel(0, -90)
      await page.keyboard.up('Control')
      await page.waitForFunction(z => window.petTest.snapshot().canvasZoom > z, before.graph.canvasZoom)
      assert.equal(await actor.getAttribute('data-pet-grip'), grip, 'Zoom must not cancel the bite')
      await page.clock.runFor(17700)
      await page.locator('[data-pet-trick]').waitFor({ state: 'detached' })
      assert.deepEqual(await page.evaluate(() => window.flurryGrips), Array(9).fill(grip),
        'All nine extra bites stay on the original node through the viewport changes')
      assert.ok((await styles()).every(([, mask]) => mask === 'none'))
      const after = await graph()
      assert.deepEqual(after, { ...before.graph, canvasZoom: after.canvasZoom, canvasOffset: after.canvasOffset })
    }
    assert.deepEqual(await page.evaluate(() => {
      const { requests, generated, cancelled } = window.petTest
      return [requests.length, generated, cancelled]
    }), [0, 0, 0])
  }
  // User input dismisses the drawing without consuming the first action.
  await begin(.56, '', true)
  await page.locator('[data-pet-stuck]').waitFor()
  const toy = await toss.boundingBox()
  const covered = await cards.last().boundingBox()
  const x = covered.x + covered.width / 2, y = covered.y + covered.height / 2
  assert.ok(x > toy.x && x < toy.x + toy.width && y > toy.y && y < toy.y + toy.height)
  // No pointermove to dismiss the impact before the user's first press.
  await page.mouse.down()
  await page.mouse.up()
  await toss.waitFor({ state: 'detached' })
  assert.equal(await glass.count(), 0)
  assert.deepEqual((await graph()).selectedNodeIds, ['shot-1'])

  const inFlight = await begin(.56)
  await toss.waitFor()
  await page.mouse.wheel(0, -100)
  await toss.waitFor({ state: 'detached' })
  assert.equal(await glass.count(), 0)
  await page.waitForFunction(y =>
    Math.abs(document.querySelector('.generation-canvas-v2-node').getBoundingClientRect().y - y) > 10, inFlight.box.y)

  const untouched = await begin(.56)
  await page.locator('[data-pet-stuck]').waitFor()
  const placed = await toss.boundingBox()
  await page.clock.runFor(10000)
  assert.equal(await actor.getAttribute('data-pet-trick'), null, 'The pet finishes the throw and can move on')
  await page.clock.fastForward(180000)
  assert.equal(await toss.count(), 1, 'The same toy stays past the next idle interval')
  assert.deepEqual(await toss.boundingBox(), placed)
  assert.deepEqual(await graph(), untouched.graph)
  await checkImpact()
  await page.setViewportSize({ width: 700, height: 500 })
  await checkImpact()
  assert.ok((await toss.boundingBox()).width < placed.width * .7, 'Scale down with the smaller canvas')
  await capture('toss-compact')
  await page.mouse.move(101, 130)
  await toss.waitFor({ state: 'detached' })
  assert.equal(await glass.count(), 0)
  await page.setViewportSize({ width: 1360, height: 840 })

  // Space is captured by the canvas before ordinary keyboard listeners.
  await begin(.56)
  await page.locator('[data-pet-stuck]').waitFor()
  await page.clock.runFor(10000)
  await page.keyboard.down('Space')
  await page.locator('[data-space-pan]').waitFor()
  await toss.waitFor({ state: 'detached' })
  await page.keyboard.up('Space')
  await page.locator('[data-space-pan]').waitFor({ state: 'detached' })

  const zoom = await begin(.56)
  await page.locator('[data-pet-stuck]').waitFor()
  await page.keyboard.down('Control')
  await toss.waitFor({ state: 'detached' })
  await page.mouse.wheel(0, -120)
  await page.keyboard.up('Control')
  await page.waitForFunction(w =>
    document.querySelector('.generation-canvas-v2-node').getBoundingClientRect().width > w + 10, zoom.box.width)
  await page.waitForFunction(z => window.petTest.snapshot().canvasZoom > z, zoom.graph.canvasZoom)
  const zoomed = await graph()
  assert.deepEqual(zoomed, { ...zoom.graph, canvasZoom: zoomed.canvasZoom, canvasOffset: zoomed.canvasOffset },
    'Zoom changes only the viewport, leaving nodes, history and selection alone')

  // Without any input, a node prank still has an end. Hold the finished
  // illusion briefly, clear it, and leave the next ordinary decision intact.
  const unattended = await begin(.74)
  await page.locator('[data-pet-trick="kick"][data-pet-pose="tease"]:not([data-pet-contact])').waitFor()
  await page.clock.fastForward(9000)
  assert.equal(await actor.getAttribute('data-pet-trick'), 'kick')
  assert.equal(await drawings.count(), 1)
  assert.deepEqual(await styles(), unattended.styles)
  await page.clock.fastForward(3500)
  await page.locator('[data-pet-trick]').waitFor({ state: 'detached' })
  assert.equal(await drawings.count(), 0)
  assert.deepEqual(await styles(), unattended.styles)
  assert.deepEqual(await graph(), unattended.graph)
  await page.clock.fastForward(2600)
  await page.waitForFunction(() => document.querySelector('[data-canvas-pet]').dataset.petPose !== 'idle')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.clock.fastForward(160000)
  assert.equal(await actor.getAttribute('data-pet-trick'), null)
  console.log('PASS isolated idle scenes, visual-only node changes, immediate recovery, pan and reduced motion')
})
