// node tests/ux/canvas-pet-gnaw.e2e.mjs
import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-pet.fixture.tsx', 'canvas-pet-gnaw', async (page, { base, output }) => {
  page.setDefaultTimeout(10000)
  await page.clock.install()
  await page.setViewportSize({ width: 1360, height: 840 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.addInitScript(() => {
    localStorage.setItem('oxlyc.canvas-pet.v1', 'true')
    Math.random = () => .1 // sneak
  })
  await page.route('**/image/*.png', route => route.fulfill({
    path: path.resolve('resources/onboarding-demo', route.request().url().endsWith('/0.png') ? 'shot-2.jpg' : 'shot-3.jpg'),
    contentType: 'image/jpeg',
  }))
  const graph = () => page.evaluate(() => {
    const state = window.petTest.snapshot()
    // Selecting the card measures its inline editor. Exclude just that layout
    // cache while comparing the actual graph, media, positions and history.
    const nodes = state.nodes.map(n => ({
      ...n, meta: Object.fromEntries(Object.entries(n.meta).filter(([key]) => !key.startsWith('inlineComposer'))),
    }))
    return { ...state, nodes }
  })
  const pet = page.locator('[data-canvas-pet]')
  const grip = page.locator('[data-pet-grip][data-pet-snack="sneak"]')
  const dragging = page.locator('.generation-canvas-v2__stage[data-dragging="true"]')
  const startSnack = async () => {
    await page.goto(base)
    await page.waitForFunction(() => window.petTest.snapshot().nodes.every(n => n.meta.imageWidth && n.meta.imageHeight))
    await pet.waitFor()
    await page.mouse.move(100, 130)
    await page.evaluate(() => { Math.random = () => .46 })
    await page.clock.fastForward(4500)
    await page.locator('[data-pet-pose="idle"]').waitFor()
    await page.clock.runFor(500)
    const before = await graph()
    await page.clock.fastForward(91000)
    await grip.waitFor()
    return before
  }
  const before = await startSnack()
  const id = await grip.getAttribute('data-pet-grip')
  const target = page.locator(`.generation-canvas-v2-node[data-node-id="${id}"]`)
  const node = snapshot => snapshot.nodes.find(n => n.id === id)

  // Count actual bursts, not renders. A frozen pose during the drag must fail.
  await grip.evaluate(el => {
    const trace = window.gnaw = { start: Date.now(), bites: 0, lines: new Set(), slip: 0, frames: 0 }
    const card = document.querySelector(`.generation-canvas-v2-node[data-node-id="${el.dataset.petGrip}"]`)
    const stage = card.closest('.generation-canvas-v2__stage')
    const a = el.getBoundingClientRect(), c = card.getBoundingClientRect()
    const follow = () => {
      if (stage.dataset.dragging === 'true') {
        const pet = el.getBoundingClientRect(), node = card.getBoundingClientRect()
        trace.slip = Math.max(trace.slip, Math.abs(pet.x - node.x - (a.x - c.x)),
          Math.abs(pet.y - node.y - (a.y - c.y)))
        trace.frames++
      }
      trace.frame = requestAnimationFrame(follow)
    }
    follow()
    let crumbs
    const sample = () => {
      const burst = el.querySelector('.pet-crumbs')
      if (burst && burst !== crumbs) trace.bites++
      crumbs = burst
      const line = el.querySelector('.pet-aside')?.textContent
      if (line) trace.lines.add(line)
      if (!el.hasAttribute('data-pet-grip')) {
        trace.elapsed = Date.now() - trace.start
        cancelAnimationFrame(trace.frame)
        observer.disconnect()
      }
    }
    const observer = new MutationObserver(sample)
    observer.observe(el, { childList: true, subtree: true, characterData: true, attributeFilter: ['data-pet-grip'] })
    sample()
  })
  const nextBite = async () => {
    const count = await page.evaluate(() => window.gnaw.bites)
    await page.waitForFunction(n => window.gnaw.bites > n, count, { timeout: 5000 })
  }
  await grip.locator('[data-gnaw="open"]').waitFor()
  await nextBite()
  assert.deepEqual(await graph(), before, 'The first bite must not edit the graph')
  const [card, actor] = await Promise.all([target.boundingBox(), pet.boundingBox()])
  const x = card.x + card.width / 2, y = card.y + card.height / 2
  const checkAnchor = async () => {
    // Allow the canvas preview to flush before measuring both elements together.
    const current = await pet.evaluate(async (el, target) => {
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      const a = el.getBoundingClientRect(), c = target.getBoundingClientRect()
      return { id: el.dataset.petGrip, dx: a.x - c.x, dy: a.y - c.y, x: c.x, y: c.y }
    }, await target.elementHandle())
    assert.equal(current.id, id)
    assert.ok(Math.abs(current.dx - (actor.x - card.x)) < 5 && Math.abs(current.dy - (actor.y - card.y)) < 5,
      'The same pet must travel with the card before and after release')
    return current
  }
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x - 72, y - 43, { steps: 9 })
  await dragging.waitFor()
  const first = await checkAnchor()
  assert.ok(first.x < card.x - 50 && first.y < card.y - 25)
  await nextBite()
  await page.mouse.move(x + 108, y + 54, { steps: 14 })
  const second = await checkAnchor()
  assert.ok(second.x > card.x + 80 && second.y > card.y + 30)
  assert.deepEqual((await graph()).nodes, before.nodes, 'The drag is still a transient preview')
  await page.screenshot({ path: path.join(output, 'dragging.png') })
  await page.mouse.up()
  await dragging.waitFor({ state: 'detached' })
  await nextBite()
  await checkAnchor()
  const dragged = await graph()
  assert.notDeepEqual(node(dragged).position, node(before).position)
  const expected = structuredClone(before)
  node(expected).position = node(dragged).position
  assert.deepEqual(dragged, { ...expected, canUndo: true, selectedNodeIds: [id] })
  assert.equal(await page.locator('[data-pet-chat]').count(), 0)

  await page.clock.runFor(12000)
  await grip.waitFor({ state: 'detached' })
  await page.waitForFunction(() => window.gnaw.elapsed > 0)
  const [elapsed, bites, lines, slip, frames] = await page.evaluate(() => {
    const { elapsed, bites, lines, slip, frames } = window.gnaw
    return [elapsed, bites, lines.size, slip, frames]
  })
  assert.ok(frames >= 3 && slip < 5, `Grip slipped by ${slip}px across ${frames} drag frames`)
  assert.ok(elapsed >= 12000 && elapsed < 23000, `Unexpected grip duration: ${elapsed} ms`)
  assert.ok(bites >= 5 && lines >= 2, `Expected several bites and reactions, saw ${bites} bites and ${lines} lines`)
  assert.equal(await target.evaluate(el => getComputedStyle(el).clipPath), 'none')
  assert.equal(await pet.locator('.pet-crumbs, [data-gnaw="open"]').count(), 0)
  assert.deepEqual(await graph(), dragged, 'Finishing the snack leaves the user’s move intact')
  await page.keyboard.press('Control+z')
  await page.waitForFunction(() => window.petTest.snapshot().canRedo)
  const undone = await graph()
  assert.deepEqual(undone.nodes, before.nodes, 'A single undo restores the original position')
  assert.equal(undone.canUndo, before.canUndo)
  assert.deepEqual(await page.evaluate(() => {
    const { requests, generated, cancelled } = window.petTest
    return [requests.length, generated, cancelled]
  }), [0, 0, 0])
  // The second result can outlast the usual ten-second delivery window.
  // Her route to it goes around the first card and both composers.
  await startSnack()
  await grip.locator('[data-gnaw="chomp"]').waitFor()
  const other = await grip.getAttribute('data-pet-grip') === 'shot-1' ? 'shot-0' : 'shot-1'
  await page.evaluate(id => { window.petTest.start(id); window.petTest.finishNode(id) }, other)
  const result = await graph()
  await page.clock.runFor(11500)
  assert.equal(await grip.count(), 1, 'A new result waits for the current bite sequence')
  await page.clock.runFor(6700)
  await grip.waitFor({ state: 'detached' })
  await page.locator(`[data-pet-visiting="${other}"] .pet-aside`).waitFor()
  assert.deepEqual(await graph(), result)
  console.log(`PASS ${bites} bites and ${lines} reactions over ${elapsed} ms, ${slip}px slip in ${frames} drag frames, release, cleanup and undo`)
})
