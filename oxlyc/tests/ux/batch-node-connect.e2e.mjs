import assert from 'node:assert/strict'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/inline-node-composer.fixture.tsx', 'batch-node-connect', async (page, { base }) => {
  await page.setViewportSize({ width: 1500, height: 1050 })
  await page.goto(base)
  await page.locator('[data-inline-composer]').first().waitFor()
  await page.evaluate(() => {
    window.inlineTest.load(3)
    const store = window.inlineTest.canvas.getState()
    for (const [index, y] of [[0, 150], [1, 520]]) store.updateNode(`node-${index}`, { kind: 'image', position: { x: 100, y }, size: { width: 260, height: 160 }, result: { type: 'image', url: `/image/${index}.png`, createdAt: 1 } })
    store.updateNode('node-2', { kind: 'video', position: { x: 700, y: 230 }, size: { width: 500, height: 280 }, meta: { modelKey: 'fixture-seedance', modelVendor: 'fixture', archetype: { id: 'libtv-seedance-25', modeId: 'firstlast' } } })
    window.inlineTest.canvas.setState({ selectedNodeIds: ['node-0', 'node-1'] })
  })
  const handle = page.locator('[data-selection-connection=right]')
  await handle.waitFor()
  // Keep the same selection while the live camera zooms and pans.
  for (const [zoom, offset] of [[0.2, { x: 180, y: 230 }], [3, { x: -300, y: -680 }], [1, { x: 0, y: 0 }]]) {
    await page.evaluate(({ zoom, offset }) => window.inlineTest.zoom(zoom, offset), { zoom, offset })
    const box = await handle.boundingBox()
    const selection = await page.locator('.generation-canvas-v2__selection-bounds').boundingBox()
    assert.ok(Math.abs(box.height - Math.max(24, Math.min(30, zoom * 30))) < 0.1)
    assert.ok(Math.abs(box.x + box.width / 2 - selection.x - selection.width + zoom) <= box.width / 2,
      'Original output stays attached to its border at ' + zoom)
  }
  const start = await handle.boundingBox()
  const original = await page.evaluate(() => window.inlineTest.canvas.getState().nodes.map(node => node.position))
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2)
  await page.mouse.down()
  await page.mouse.move(900, 330, { steps: 10 })
  await page.mouse.up()
  await page.waitForTimeout(100)
  const result = await page.evaluate(() => ({ edges: window.inlineTest.canvas.getState().edges, positions: window.inlineTest.canvas.getState().nodes.map(node => node.position) }))
  assert.deepEqual(result.edges.map(edge => [edge.source, edge.target, edge.mode]), [['node-0', 'node-2', 'first_frame'], ['node-1', 'node-2', 'last_frame']])
  assert.deepEqual(result.positions, original)
  const thumbnails = page.locator('[data-node-id="node-2"] .node-inline-composer__thumbnail')
  assert.equal(await thumbnails.count(), 2)
  assert.equal(await thumbnails.locator('img').count(), 2)
  assert.equal(await thumbnails.locator('svg').count(), 0)
  // Escape cancels a fresh drag without moving nodes or creating edges.
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2)
  await page.mouse.down()
  await page.mouse.move(530, 350)
  await page.keyboard.press('Escape')
  await page.mouse.up()
  assert.equal(await page.evaluate(() => window.inlineTest.canvas.getState().pendingConnectionSourceId), '')
  assert.equal(await page.evaluate(() => window.inlineTest.canvas.getState().edges.length), 2)
  console.log('Batch handle drag, frame thumbnails, stationary selection and Escape cancellation passed.')
})
