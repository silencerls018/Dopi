// node tests/ux/canvas-pet-hideout.e2e.mjs
import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-pet.fixture.tsx', 'canvas-pet-hideout', async (page, { base, output }) => {
  await page.setViewportSize({ width: 1360, height: 840 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.addInitScript(() => {
    localStorage.setItem('oxlyc.canvas-pet.v1', 'true')
    // The session and its shuffle bag capture Math.random at creation.
    // Pick a story, then peek (fifth of seven) in that same turn. Let the
    // actual walk, pose changes, pointer reactions and rests run in real time.
    let first = true
    Math.random = () => {
      if (!first) return .60
      first = false
      queueMicrotask(() => { first = true })
      return .95
    }
  })
  await page.route('**/image/*.png', route => route.fulfill({
    path: path.resolve('resources/onboarding-demo', route.request().url().endsWith('/0.png') ? 'shot-2.jpg' : 'shot-3.jpg'),
    contentType: 'image/jpeg',
  }))
  await page.goto(base)
  await page.waitForFunction(() => window.petTest?.snapshot().nodes.every(n => n.meta.imageWidth && n.meta.imageHeight))
  await page.mouse.move(90, 120)
  const snapshot = () => page.evaluate(() => window.petTest.snapshot())
  const before = await snapshot()
  const actor = page.locator('[data-canvas-pet][data-pet-session="peek"]')
  const hidden = actor.locator('[data-pet-hideout]')
  const wait = (phase, timeout = 8000) =>
    actor.locator(`[data-pet-hideout="${phase}"]`).waitFor({ state: 'attached', timeout })

  async function dock() {
    const spot = await actor.evaluate(el => {
      const edge = el.dataset.hideEdge
      const pet = el.getBoundingClientRect()
      const x = pet.left + pet.width / 2, y = pet.top + pet.height / 2
      const point = {
        left: [pet.right + 4, y], right: [pet.left - 4, y],
        top: [x, pet.bottom + 12], bottom: [x, pet.top - 6],
      }[edge]
      if (!point) return
      for (const card of document.querySelectorAll('.generation-canvas-v2-node[data-node-id]')) {
        const r = card.getBoundingClientRect()
        const side = edge === 'left' || edge === 'right'
        if (Math.abs(r[edge] - point[side ? 0 : 1]) > 1.5 ||
            (side ? y < r.top || y > r.bottom : x < r.left || x > r.right)) continue
        const hitX = Math.max(r.left + 2, Math.min(r.right - 2, point[0]))
        const hitY = Math.max(r.top + 2, Math.min(r.bottom - 2, point[1]))
        const portrait = el.querySelector('.pet-hideout__portrait').getBoundingClientRect()
        const depth = (edge === 'right' || edge === 'bottom' ? 1 : -1) * (portrait[edge] - r[edge])
        return { id: card.dataset.nodeId, edge, x, y, depth, clickable: card.contains(document.elementFromPoint(hitX, hitY)) }
      }
    })
    assert.ok(spot, 'Hiding requires a real edge under the face')
    assert.ok(spot.clickable, 'The drawing must not capture clicks inside the node')
    assert.equal(await actor.locator('.pet-character').count(), 0, 'No full-body sprite behind the head')
    return spot
  }
  async function capture(name, delay) {
    await page.waitForTimeout(delay)
    assert.equal(await hidden.getAttribute('data-pet-hideout'), name)
    const spot = await dock()
    await page.screenshot({ path: path.join(output, name + '.png') })
    return spot
  }

  await wait('eyes', 21000)
  const first = await capture('eyes', 440)
  await wait('head')
  const head = await capture('head', 480)
  assert.deepEqual(head, { ...first, depth: head.depth })
  assert.ok(head.depth > first.depth + 5, 'Move the portrait out from behind the card to reveal the head')
  await page.mouse.move(head.x, head.y)
  await wait('duck', 450)
  const duck = await capture('duck', 230)
  assert.deepEqual(duck, { ...first, depth: duck.depth })
  assert.ok(duck.depth < first.depth - 10, 'The pointer sends her back behind the card')
  await page.mouse.move(90, 120)
  await wait('head', 450)
  await hidden.waitFor({ state: 'detached', timeout: 12000 })
  await wait('eyes', 18000)
  const second = await dock()
  assert.deepEqual(await snapshot(), before, 'Repeated hiding does not edit the canvas or its history')

  // Remove the hiding place mid-pose without first touching or moving the pet.
  await page.evaluate(id => {
    const state = window.petTest.snapshot()
    window.petTest.restoreArt({ ...state, nodes: state.nodes.filter(n => n.id !== id), edges: [] })
  }, second.id)
  await page.locator(`.generation-canvas-v2-node[data-node-id="${second.id}"]`).waitFor({ state: 'detached' })
  await page.locator('[data-pet-hideout]').waitFor({ state: 'detached', timeout: 1500 })
  await page.locator('[data-canvas-pet]').waitFor()
  assert.deepEqual(await page.evaluate(() => {
    const { generated, cancelled, requests } = window.petTest
    return [generated, cancelled, requests.length]
  }), [0, 0, 0])
  console.log('PASS hiding behind a node, pointer retreat and return, repeat play, edge hit testing and removal')
})
