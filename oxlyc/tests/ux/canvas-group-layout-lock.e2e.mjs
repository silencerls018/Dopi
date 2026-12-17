/* global interactionTest, localStorage, getComputedStyle */
import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-node-interactions.fixture.tsx', 'canvas-group-layout-lock', async (page, { base, output }) => {
  await page.setViewportSize({ width: 1250, height: 780 })
  await page.addInitScript(() => {
    localStorage.setItem('oxlyc:canvas:composer-pinned', 'false')
    localStorage.setItem('oxlyc.canvas-appearance.v1', JSON.stringify({ starfield: true, starfieldStyle: 'stars' }))
  })
  await page.goto(base + '?zoom=0.45')
  await page.locator('[data-node-id="node-0"]').waitFor()
  await page.evaluate(() => {
    const s = interactionTest.canvas.getState()
    const nodes = [0, 1, 2].map(i => ({
      id: 'card-' + i, title: '镜头 0' + (i + 1), kind: 'image', categoryId: 'shots', status: 'success',
      position: { x: i % 2 ? 990 : 360, y: 270 + i * 360 }, size: { width: 480, height: 270 },
      meta: { userResized: true }, shotIndex: i + 1,
      result: { id: 'img' + i, type: 'image', createdAt: 1 + i, url: '/canvas-scenes/' + (i % 2 ? 'neon-harbor' : 'daybreak') + '.webp' },
    }))
    s.restoreSnapshot({ nodes, edges: [], groups: [] })
    s.selectNodes(nodes.map(n => n.id))
    s.groupSelectedNodes('shots', '场景方案')
    s.clearSelection()
  })
  const group = page.locator('.generation-canvas-v2__group-box').first()
  const label = group.locator('.generation-canvas-v2__group-box-label')
  const lock = group.locator('.generation-canvas-v2__group-lock')
  const title = group.locator('.generation-canvas-v2__group-name')
  const shot = name => page.screenshot({ path: path.join(output, name + '.png') })
  const closeUp = async name => {
    const box = await group.boundingBox()
    await page.screenshot({ path: path.join(output, name + '.png'), clip: {
      x: box.x - 36, y: box.y - 54, width: box.width + 72, height: box.height + 90,
    } })
  }
  const positions = () => page.evaluate(() => interactionTest.canvas.getState().nodes.map(n => n.position))
  const revision = () => page.evaluate(() => interactionTest.canvas.getState().persistRevision)
  const card = page.locator('[data-node-id="card-0"]').first()
  await title.waitFor()
  await page.waitForTimeout(460)
  assert.equal(await page.locator('.generation-canvas-v2__stage').getAttribute('data-starfield'), 'true')
  const paint = await group.evaluate(el => [getComputedStyle(el).backgroundColor, getComputedStyle(el).backdropFilter])
  assert.notEqual(paint[0], 'rgba(0, 0, 0, 0)')
  assert.match(paint[1], /blur/)
  await title.dblclick()
  const input = group.locator('input')
  await input.fill('城市远景')
  await input.press('Enter')
  assert.equal(await title.innerText(), '城市远景')
  await page.evaluate(() => interactionTest.canvas.getState().clearSelection())
  const before = await positions()
  await lock.click({ timeout: 3000 })
  await page.waitForTimeout(300)
  assert.equal(await lock.getAttribute('aria-pressed'), 'true')
  const aligned = await positions()
  assert.equal(new Set(aligned.map(p => p.y)).size, 1)
  assert.ok(aligned[0].x < aligned[1].x && aligned[1].x < aligned[2].x)
  await page.mouse.move(30, 300)
  await shot('locked')
  await closeUp('locked-detail')
  await page.evaluate(() => interactionTest.canvas.getState().undo())
  assert.deepEqual(await positions(), before)
  await page.evaluate(() => interactionTest.canvas.getState().redo())
  assert.deepEqual(await positions(), aligned)
  async function dragFirst(locked) {
    const start = await positions()
    const rev = await revision()
    const box = await card.boundingBox()
    const x = box.x + box.width / 2
    const y = box.y + box.height / 2
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + 45, y + 36, { steps: 12 })
    await page.waitForTimeout(65)
    assert.deepEqual(await positions(), start)
    if (locked) {
      const translated = await group.evaluate(el => el.style.translate)
      assert.ok(translated)
      assert.equal(await group.evaluate(el => getComputedStyle(el).backdropFilter), 'none')
    }
    await page.mouse.up()
    await page.waitForTimeout(300)
    const after = await positions()
    const dx = after[0].x - start[0].x
    const dy = after[0].y - start[0].y
    assert.ok(dx > 0 && dy > 0)
    assert.deepEqual(after, start.map((p, i) => i && !locked ? p : { x: p.x + dx, y: p.y + dy }))
    assert.equal(await revision(), rev + 1)
    assert.deepEqual(await page.evaluate(() => interactionTest.canvas.getState().selectedNodeIds), ['card-0'])
  }
  await dragFirst(true)
  await shot('member-selected')
  assert.equal(await card.locator('.generation-canvas-v2-node__resize-zone').count(), 0)
  const bar = card.locator('[data-node-floating-toolbar="true"][aria-hidden="false"]').first()
  if (await bar.count()) {
    const a = await bar.boundingBox()
    const b = await label.boundingBox()
    assert.ok(a.y + a.height <= b.y || b.y + b.height <= a.y || a.x >= b.x + b.width || b.x >= a.x + a.width, 'Node toolbar covers group header')
  }
  const moved = await positions()
  await title.click()
  assert.equal(await page.evaluate(() => interactionTest.canvas.getState().selectedNodeIds.length), 3)
  await lock.click({ timeout: 3000 })
  assert.equal(await lock.getAttribute('aria-pressed'), 'false')
  assert.deepEqual(await positions(), moved)
  assert.deepEqual(await page.evaluate(() => interactionTest.canvas.getState().selectedNodeIds), [])
  await dragFirst(false)
  assert.equal(await card.locator('.generation-canvas-v2-node__resize-zone').count(), 8)
  await page.evaluate(() => interactionTest.canvas.getState().clearSelection())
  await lock.click()
  await group.locator('[aria-expanded=true]').click()
  await page.mouse.move(30, 300)
  await shot('folded-locked')
  await closeUp('folded-detail')
  assert.equal(await lock.getAttribute('aria-pressed'), 'true')
  await lock.click()
  assert.equal(await lock.getAttribute('aria-pressed'), 'false')
  assert.equal(await page.evaluate(() => interactionTest.audit.generationRequests), 0)
  console.log('PASS: frosted surface, rename, lock, arrange, undo/redo, drag preview, one save, unlock, individual drag and folded lock.')
}, { vite: true })
