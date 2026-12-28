import assert from 'node:assert/strict'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-node-interactions.fixture.tsx', 'canvas-node-title', async (page, { base }) => {
  await page.goto(base + '?zoom=0.45')
  const node = page.locator('[data-render-mode="lightweight"][data-node-id="node-0"]')
  await page.evaluate(async () => {
    const { canvas, setCanvasPerformanceMode } = interactionTest
    const sample = canvas.getState().nodes[0]
    const nodes = Array.from({ length: 1000 }, (_, i) => ({
      ...sample, id: 'node-' + i, title: '场记 ' + i, position: { x: 120 + i * 400, y: 120 },
      // The fixture serves a 1x1 PNG. Don't count asynchronous image measurements as title commits.
      meta: { ...sample.meta, imageWidth: 1, imageHeight: 1, imageAspectRatio: 1 },
      result: { ...sample.result, width: 1, height: 1 },
    }))
    canvas.getState().restoreSnapshot({ nodes, edges: [], groups: [], selectedNodeIds: [] })
    await setCanvasPerformanceMode(true)
  })
  await node.waitFor()
  const title = node.locator('[data-canvas-node-title]')
  const display = title.getByRole('button')
  const input = title.getByRole('textbox')
  const snapshot = () => page.evaluate(() => {
    const state = interactionTest.canvas.getState()
    return { title: state.nodes[0].title, revision: state.persistRevision }
  })

  await display.click()
  const before = await snapshot()
  await input.pressSequentially('Shot 2026')
  await input.dispatchEvent('keydown', { key: 'Enter', isComposing: true })
  assert.equal(await input.inputValue(), 'Shot 2026')
  assert.deepEqual(await snapshot(), before, 'Keystrokes and IME confirmation must not write to the graph')
  await input.press('Escape')
  assert.deepEqual(await snapshot(), before)

  await display.click()
  await input.fill('门口 · 雨中')
  await input.press('Enter')
  assert.deepEqual(await snapshot(), { title: '门口 · 雨中', revision: before.revision + 1 })
  await display.click()
  await input.fill('雨停')
  await input.press('Tab')
  assert.deepEqual(await snapshot(), { title: '雨停', revision: before.revision + 2 })
  await page.evaluate(() => interactionTest.canvas.getState().undo())
  assert.equal((await snapshot()).title, '门口 · 雨中')
  await page.evaluate(() => interactionTest.canvas.getState().undo())
  assert.equal((await snapshot()).title, before.title)

  await display.click()
  await page.evaluate(() => interactionTest.canvas.getState().updateNode('node-0', { title: '更新后的场记' }))
  const external = await snapshot()
  await input.press('Tab')
  assert.deepEqual(await snapshot(), external, 'Dismissing an untouched input must preserve the external rename')
  console.log('PASS 1,000-node overview: native typing, IME, Escape, single commits, independent undo and concurrent title updates')
})
