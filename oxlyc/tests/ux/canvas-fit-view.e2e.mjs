import assert from 'node:assert/strict'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-node-interactions.fixture.tsx', 'unified-insertion/fit-view', async (page, { base }) => {
  await page.goto(base)
  await page.locator('[data-viewport-ready=true]').waitFor()
  const nodes = Array.from({ length: 9 }, (_, i) => ({
    id: 'shot-' + i, kind: 'text', categoryId: 'shots', title: '镜头 ' + (i + 1),
    position: { x: (i % 3 - 1) * 580, y: (Math.floor(i / 3) - 1) * 900 },
    size: { width: 320, height: 240 },
  }))
  await page.evaluate(nodes => globalThis.interactionTest.canvas.getState().restoreSnapshot({
    nodes, edges: [], groups: [], selectedNodeIds: [],
  }), nodes)
  for (const [width, height] of [[1366, 768], [1920, 1200]]) {
    await page.setViewportSize({ width, height })
    await page.getByRole('button', { name: '适应视图', exact: true }).click()
    await page.waitForTimeout(400)
    const nav = await page.locator('.canvas-category-navigation').boundingBox()
    const titles = await page.locator('[data-canvas-node-title]').evaluateAll(els =>
      els.map(el => el.getBoundingClientRect().top))
    assert.equal(titles.length, nodes.length)
    assert.ok(Math.min(...titles) > nav.y + nav.height, 'First-row titles must clear the fixed category bar')
    assert.deepEqual(await page.evaluate(() => globalThis.interactionTest.canvas.getState().nodes.map(n => n.position)),
      nodes.map(n => n.position), 'Fitting the camera must not move any node')
  }
})
