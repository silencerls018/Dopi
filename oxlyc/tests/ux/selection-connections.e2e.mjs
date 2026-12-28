/* global document, interactionTest, requestAnimationFrame */
import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-node-interactions.fixture.tsx', 'selection-connections', async (page, { base, output }) => {
  await page.setViewportSize({ width: 1400, height: 900 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.route('**/image/*.png', route => {
    const i = Number(route.request().url().match(/(\d+)\.png/)[1])
    const color = ['#4991bd', '#5d7ada', '#d7956a', '#278f93', '#7299b0', '#d57572', '#9477a7'][i % 7]
    return route.fulfill({ contentType: 'image/svg+xml', body: `<svg xmlns="http://www.w3.org/2000/svg" width="500" height="300">
      <defs><linearGradient id="l" x2="0.2" y2="1"><stop stop-color="#151833"/><stop offset="1" stop-color="${color}"/></linearGradient></defs>
      <rect width="500" height="300" fill="url(#l)"/><circle cx="${110 + i % 3 * 119}" cy="121" r="54" fill="#f7d0ba"/>
      <path d="M0 300 V200 L120 143 L245 235 L380 178 L500 217 V300" fill="#171830" opacity="0.7"/></svg>` })
  })
  const toolbar = page.locator('.generation-canvas-v2__selection-toolbar')
  const handle = page.locator('[data-selection-connection="right"]')
  const ports = page.locator('.generation-canvas-v2__selection-bounds [data-selection-connection]')
  const target = page.locator('[data-node-id="video"]')
  const read = () => page.evaluate(() => {
    const state = interactionTest.canvas.getState()
    return { selected: state.selectedNodeIds, edges: state.edges.map(e => [e.source, e.target, e.mode]),
      positions: state.nodes.map(n => n.position), pending: state.pendingConnectionSourceId, tasks: interactionTest.audit.generationRequests }
  })
  async function select(zoom, count, gap = 240) {
    await page.goto(`${base}?zoom=${zoom}`)
    await page.locator('[data-node-id="node-0"]').waitFor()
    assert.equal(await handle.count(), 0)
    await page.evaluate(({ zoom, count, gap }) => {
      const { canvas } = interactionTest
      const store = canvas.getState()
      const sample = store.nodes[0]
      const cols = zoom > 1 ? 1 : Math.min(5, count)
      const x = (zoom > 1 ? 40 : 185) / zoom
      const y = (zoom > 1 ? -295 : 150) / zoom
      const images = Array.from({ length: count }, (_, i) => ({
        ...sample, id: 'img' + i, title: '画面 ' + (i + 1),
        position: { x: x + i % cols * 330, y: y + Math.floor(i / cols) * 430 },
        result: { type: 'image', id: 'r' + i, url: '/image/' + i + '.png', createdAt: 2 },
      }))
      const video = { id: 'video', kind: 'video', title: '视频', categoryId: 'shots', status: 'idle',
        position: { x: x + (cols - 1) * 330 + 300 + gap / zoom, y: y + Math.floor((count - 1) / cols) * 215 + 90 },
        size: { width: 400, height: 240 }, meta: { userResized: true, previewHeight: 240,
          modelKey: 'fixture-seedance', modelVendor: 'fixture', archetype: { id: 'libtv-seedance-25', modeId: count === 19 ? 'multimodal' : 'firstlast' } } }
      const ids = images.map(n => n.id)
      store.restoreSnapshot({ nodes: [...images, video], edges: [], groups: [], selectedNodeIds: ids })
      canvas.setState({ selectedNodeIds: ids })
    }, { zoom, count, gap })
    await handle.waitFor()
    await page.waitForFunction(count => document.querySelectorAll('.generation-canvas-v2-node[data-node-id]').length === count, count + 1)
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  }

  for (const [zoom, count, gap] of [[0.2, 19, 240], [0.2, 2, 25], [0.35, 2, 27], [0.5, 4, 100], [0.75, 4, 100], [0.9, 2, 240], [1, 2, 240], [1.5, 2, 240], [2, 2, 240], [3, 2, 240]]) {
    await select(zoom, count, gap)
    assert.equal(await ports.count(), 2)
    const start = await handle.boundingBox()
    assert.equal(await toolbar.locator('[data-selection-link]').count(), 0)
    const expected = Math.max(24, Math.min(30, zoom * 30))
    for (const port of await ports.all()) {
      const r = await port.boundingBox()
      assert.ok(Math.abs(r.width - expected) < 0.1 && Math.abs(r.height - expected) < 0.1)
      assert.ok(await port.evaluate(el => {
        const r = el.getBoundingClientRect()
        return [0.2, 0.5, 0.8].every(x => [0.2, 0.5, 0.8].every(y =>
          el.contains(document.elementFromPoint(r.left + r.width * x, r.top + r.height * y))))
      }), 'Original port blocked at ' + zoom + ' with ' + count + ' nodes')
    }
    if (zoom === 0.2) {
      // At overview scale the old floating pill covered both invisible port areas and resize handles.
      const edgeNode = page.locator('[data-node-id="img' + (count === 19 ? 14 : 1) + '"]')
      for (const selector of ['.generation-canvas-v2-node__magnetic-handle[data-side="right"]', '.generation-canvas-v2-node__resize-zone--e']) {
        assert.ok(await edgeNode.locator(selector).evaluate(el => {
          const r = el.getBoundingClientRect()
          return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))
        }), 'A batch button must never cover ' + selector)
      }
      const selected = await page.locator('.generation-canvas-v2__selection-bounds').boundingBox()
      const bar = await toolbar.boundingBox()
      assert.ok(bar.y + bar.height <= selected.y || bar.y >= selected.y + selected.height)
    }
    if (count === 19) {
      await page.waitForFunction(() => [...document.querySelectorAll('[data-node-id^="img"] img')].filter(img => img.naturalWidth === 500).length >= 19)
      await page.screenshot({ path: path.join(output, 'overview.png'), clip: { x: 180, y: 175, width: 835, height: 500 } })
    }
    const before = await read()
    await handle.click()
    await ports.first().click()
    assert.deepEqual(await read(), before, 'A short click must preserve every selected node')
    await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2)
    await page.mouse.down()
    await page.mouse.move(start.x + start.width + 2, start.y + start.height / 2, { steps: 5 })
    await page.locator('[data-connecting=true]').first().waitFor()
    assert.equal(await toolbar.isVisible(), false)
    if (zoom === 0.2) {
      const end = await target.boundingBox()
      assert.ok(start.x + start.width <= end.x + 0.1)
      await page.mouse.move(end.x + end.width / 2, end.y + end.height / 2, { steps: 6 })
      if (count === 19) {
        await page.screenshot({ path: path.join(output, 'drag.png'), clip: { x: 180, y: 175, width: 835, height: 500 } })
      }
      await page.mouse.up()
      const result = await read()
      if (count === 19) assert.deepEqual(result.edges.map(([from, to]) => [from, to]), before.selected.map(id => [id, 'video']))
      else assert.deepEqual(result.edges, [['img0', 'video', 'first_frame'], ['img1', 'video', 'last_frame']])
      assert.deepEqual(result.positions, before.positions)
      assert.equal(result.tasks, 0)
    } else {
      await page.keyboard.press('Escape')
      await page.mouse.up()
      await handle.waitFor()
      assert.deepEqual(await read(), before, 'Escape must preserve the batch')
    }
    console.log(`PASS selection connections: zoom ${zoom}, ${count} nodes, gap ${gap}`)
  }
  await page.setViewportSize({ width: 520, height: 720 })
  await select(0.2, 2, 25)
  await handle.hover({ trial: true })
  const box = await handle.boundingBox()
  assert.ok(box.x >= 0 && box.x + box.width <= 520)
})
