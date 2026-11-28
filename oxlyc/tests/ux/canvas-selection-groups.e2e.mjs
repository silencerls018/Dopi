import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-node-interactions.fixture.tsx', 'canvas-selection-groups', async (page, { base, output }) => {
  await page.setViewportSize({ width: 1500, height: 1000 })
  await page.goto(`${base}?zoom=1`)
  await page.locator('[data-node-id="node-0"]').waitFor()
  await page.evaluate(() => {
    const s = interactionTest.canvas.getState()
    s.selectNodes(['node-0', 'node-1'])
    s.groupSelectedNodes('shots')
  })
  const toolbar = page.locator('.generation-canvas-v2__selection-toolbar')
  const group = page.locator('.generation-canvas-v2__group-box').first()
  await toolbar.waitFor()
  assert.equal(await toolbar.getByText('并发', { exact: false }).count(), 0)
  const first = await toolbar.boundingBox()
  async function zoom(value) {
    await page.evaluate(value => {
      const range = document.querySelector('.generation-canvas-v2__zoom-bar input[type=range]')
      const key = Object.keys(range).find(k => k.startsWith('__reactProps$'))
      range[key].onChange({ target: { value: String(value * 100) } })
    }, value)
    await page.waitForTimeout(400)
  }
  const intersects = (a, b) => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y
  for (const value of [0.2, 0.5, 1, 1.5]) {
    await zoom(value)
    const box = await toolbar.boundingBox()
    assert.ok(Math.abs(box.height - first.height) < 1, `Toolbar height changes at ${value}`)
    assert.ok(Math.abs(box.width - first.width) < 1, `Toolbar width changes at ${value}`)
    const title = await group.locator('.generation-canvas-v2__group-box-label').boundingBox()
    assert.equal(intersects(box, title), false, `Group title overlaps toolbar at ${value}`)
    assert.ok(box.x >= 0 && box.x + box.width <= 1500)
  }
  await zoom(.2)
  await group.locator('[aria-expanded=true]').click()
  await page.waitForTimeout(100)
  assert.equal(await toolbar.count(), 0, 'Hidden group members do not retain a selection toolbar')
  const folded = await group.boundingBox()
  assert.ok(folded.width >= 219 && folded.height >= 47, JSON.stringify(folded))
  assert.equal(await group.locator('[aria-expanded=false]').count(), 1)
  await page.evaluate(() => document.querySelector('.generation-canvas-v2__stage').setAttribute('data-starfield', 'true'))
  const paint = await group.evaluate(el => ({ background: getComputedStyle(el).backgroundColor, shadow: getComputedStyle(el).boxShadow }))
  assert.notEqual(paint.background, 'rgba(0, 0, 0, 0)', 'Folded group stays opaque on a starfield')
  assert.notEqual(paint.shadow, 'none')
  await page.screenshot({ path: path.join(output, 'collapsed-group.png') })
  await group.locator('[aria-expanded=false]').click()
  await page.evaluate(() => interactionTest.canvas.getState().selectNodes(['node-0', 'node-1']))
  await toolbar.waitFor()
  await page.setViewportSize({ width: 520, height: 720 })
  await page.waitForTimeout(300)
  const narrow = await toolbar.boundingBox()
  assert.ok(narrow.x >= 0 && narrow.x + narrow.width <= 520)
  await page.screenshot({ path: path.join(output, 'narrow-toolbar.png') })
  await page.setViewportSize({ width: 1500, height: 1000 })
  await zoom(.6)
  await page.screenshot({ path: path.join(output, 'selection-toolbar.png') })
  await page.evaluate(() => interactionTest.canvas.getState().clearSelection())
  assert.equal(await toolbar.count(), 0)
  assert.equal(await page.evaluate(() => interactionTest.audit.generationRequests), 0)
  console.log('PASS: constant toolbar size at 20/50/100/150%, group title separation, readable collapse/expand, narrow viewport, selection dismissal; no model calls')
}, { vite: true })
