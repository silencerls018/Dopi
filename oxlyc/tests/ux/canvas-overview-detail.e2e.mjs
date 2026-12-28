import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/inline-node-composer.fixture.tsx', 'canvas-overview-detail', async (page, { base, output }) => {
  await page.setViewportSize({ width: 1560, height: 980 })
  await page.goto(base)
  await page.waitForFunction(() => !!window.inlineTest?.zoom)
  await page.evaluate(() => {
    const api = window.inlineTest
    api.load(38)
    for (let i = 0; i < 38; i++) api.canvas.getState().updateNode('node-' + i, {
      position: { x: 80 + (i % 8) * 700, y: 120 + Math.floor(i / 8) * 600 },
      prompt: '保留提示词和参数，缩放只改变显示细节。'.repeat(10),
    })
    for (const id of ['node-1', 'node-3', 'node-5', 'node-7', 'node-9']) api.result(id)
    // Decode every result before comparing snapshots. Zooming out can reveal
    // previously offscreen images whose first load legitimately updates metadata.
    api.zoom(0.2, { x: 30, y: 100 })
  })
  await page.waitForFunction(() => ['node-1', 'node-3', 'node-5', 'node-7', 'node-9'].every(id => {
    const node = window.inlineTest.canvas.getState().nodes.find(item => item.id === id)
    // The 1:1 fixture has the same preview area as the default 292.5 × 520 portrait.
    return node?.meta?.imageWidth === 1 && node?.meta?.imageHeight === 1 &&
      node?.size?.width === 390 && node.size.height === 390
  }))
  await page.evaluate(() => window.inlineTest.zoom(0.5, { x: 30, y: 100 }))
  await page.waitForFunction(() => document.querySelectorAll('.node-inline-composer__idle').length === 38)
  const node = page.locator('[data-node-id="node-1"]')
  await node.locator('img').first().waitFor()
  const before = await page.evaluate(() => {
    const root = document.querySelector('[data-node-id="node-1"]')
    window.keptNode = root
    window.keptImage = root.querySelector('img')
    return {
      dom: document.querySelector('.generation-canvas-v2__stage').querySelectorAll('*').length,
      nodes: JSON.stringify(window.inlineTest.canvas.getState().nodes),
      geometry: [root.style.width, root.style.height, root.style.transform],
      handles: [...root.querySelectorAll('.generation-canvas-v2-node__handle')].map(el => [el.offsetLeft, el.offsetTop]),
    }
  })
  await page.evaluate(() => window.inlineTest.zoom(0.2, { x: 30, y: 100 }))
  await page.waitForFunction(() => document.querySelectorAll('[data-composer-detail="compact"]').length === 38)
  assert.equal(await page.locator('.node-inline-composer__idle').count(), 0)
  assert.equal(await page.locator('.ProseMirror').count(), 0)
  const compact = await page.evaluate(() => {
    const root = document.querySelector('[data-node-id="node-1"]')
    return {
      dom: document.querySelector('.generation-canvas-v2__stage').querySelectorAll('*').length,
      nodes: JSON.stringify(window.inlineTest.canvas.getState().nodes),
      geometry: [root.style.width, root.style.height, root.style.transform],
      handles: [...root.querySelectorAll('.generation-canvas-v2-node__handle')].map(el => [el.offsetLeft, el.offsetTop]),
      sameNode: root === window.keptNode,
      sameImage: root.querySelector('img') === window.keptImage,
    }
  })
  assert.ok(compact.dom < before.dom * 0.7, JSON.stringify({ before: before.dom, after: compact.dom }))
  assert.equal(compact.nodes, before.nodes, 'changing detail must not edit node data')
  assert.deepEqual(compact.geometry, before.geometry)
  assert.deepEqual(compact.handles, before.handles)
  assert.ok(compact.sameNode && compact.sameImage, 'previews and node drag targets must stay mounted')
  await page.screenshot({ path: path.join(output, 'overview.png') })

  // The very first press on a compact node must both select AND drag it.
  const position = await page.evaluate(() => window.inlineTest.canvas.getState().nodes.find(n => n.id === 'node-1').position)
  const box = await node.boundingBox()
  await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.3)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width * 0.3 + 40, box.y + box.height * 0.3 + 24, { steps: 10 })
  await page.mouse.up()
  await page.waitForFunction(() => window.inlineTest.canvas.getState().nodes.find(n => n.id === 'node-1').position.x > 850)
  const moved = await page.evaluate(() => window.inlineTest.canvas.getState().nodes.find(n => n.id === 'node-1').position)
  assert.ok(Math.abs(moved.x - position.x - 200) < 2, JSON.stringify({ position, moved }))
  assert.ok(Math.abs(moved.y - position.y - 120) < 2)
  const editor = node.locator('.ProseMirror')
  await editor.waitFor()
  await editor.fill('编辑状态在缩小时保留。')
  await page.evaluate(() => { window.keptEditor = document.querySelector('[data-node-id="node-1"] .ProseMirror'); window.inlineTest.zoom(0.1) })
  assert.equal(await page.evaluate(() => window.keptEditor === document.querySelector('[data-node-id="node-1"] .ProseMirror')), true)
  assert.equal(await editor.innerText(), '编辑状态在缩小时保留。')
  assert.equal(await page.locator('.ProseMirror').count(), 1)
  await page.evaluate(() => window.inlineTest.canvas.getState().selectNode(''))
  await page.waitForFunction(() => document.querySelectorAll('[data-composer-detail="compact"]').length === 38)

  // Restoring readable zoom brings back the latest prompt and controls.
  await page.evaluate(() => window.inlineTest.zoom(0.4))
  await page.waitForFunction(() => document.querySelectorAll('.node-inline-composer__idle').length === 38)
  assert.equal(await node.locator('.node-inline-composer__prompt-preview').innerText(), '编辑状态在缩小时保留。')
  assert.equal(await node.locator('[data-inline-summary]').count(), 1)
  // Multi-selection must stay cheap; floating selected editors remain available.
  await page.evaluate(() => {
    window.inlineTest.zoom(0.2, { x: 30, y: 100 })
    window.inlineTest.canvas.getState().selectNode('node-0')
    window.inlineTest.canvas.getState().selectNode('node-1', true)
  })
  await page.waitForFunction(() => document.querySelectorAll('[data-composer-detail="compact"]').length === 38)
  assert.equal(await page.locator('.ProseMirror').count(), 0)
  await page.evaluate(() => window.inlineTest.canvas.getState().selectNode('node-0'))
  const pin = page.locator('[data-node-id="node-0"] [data-node-composer-pin]')
  await pin.click()
  await page.locator('[data-node-id="node-0"] .ProseMirror').waitFor()
  assert.equal(await page.locator('.node-inline-composer--floating').count(), 1)
  assert.equal(await page.locator('[data-composer-detail="compact"]').count(), 0)
  assert.equal(await page.evaluate(() => window.inlineTest.audit.generationRequests), 0)
  console.log(JSON.stringify({ ordinaryMode38Nodes: true, domBefore: before.dom, domAfter: compact.dom, stableMediaAndPorts: true,
    firstDragWorks: true, selectedEditorPreserved: true, zoomRestoresControls: true, floatingEditorWorks: true }))
})
