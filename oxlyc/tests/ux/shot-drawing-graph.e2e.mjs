import assert from 'node:assert/strict'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-node-interactions.fixture.tsx', 'shot-drawing-graph', async (page, { base }) => {
  await page.addInitScript(() => localStorage.setItem('oxlyc:canvas:composer-pinned', 'false'))
  await page.setViewportSize({ width: 1280, height: 1050 })
  await page.route('**/image/*.png', route => route.fulfill({ contentType: 'image/svg+xml',
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="500" height="200"><rect width="500" height="200" fill="white"/></svg>' }))
  await page.goto(base)
  await page.waitForFunction(() => !!window.interactionTest)
  await page.evaluate(() => {
    const videos = ['入场','对视','离开'].map((name, i) => ({
      id: 'v' + i, title: '1-3 · 0' + (i + 1) + ' ' + name + '（23秒）', kind: 'video', categoryId: 'shots',
      position: { x: 10, y: i * 280 },
    }))
    const images = videos.map((video, i) => ({
      id: 'd' + i, title: '站位', kind: 'image', categoryId: 'shots', position: { x: 460, y: i * 280 },
      size: { width: 500, height: 200 }, status: 'success', references: i ? ['/image/' + (i - 1) + '.png'] : [],
      result: { id: 'r' + i, type: 'image', url: '/image/' + i + '.png', createdAt: 1 },
      meta: { sceneDraftKey: 'shot-blocking:' + video.id, blockingForVideoNodeId: video.id,
        userResized: true, imageWidth: 500, imageHeight: 200, previewHeight: 200,
        ...(i ? { blockingBaseImageNodeId: 'd' + (i - 1), blockingBaseResultId: 'r' + (i - 1) } : { shotBlockingFirstInScene: true }) },
    }))
    const edges = videos.map((v, i) => ({ id: 'wire' + i, mode: 'character_ref', source: images[i].id, target: v.id }))
    interactionTest.canvas.getState().restoreSnapshot({ nodes: [...videos, ...images], edges, groups: [], selectedNodeIds: [] })
  })
  const arrows = page.locator('[data-drawing-arrow]')
  const middle = page.locator('[data-node-id="d1"][data-kind="image"]')
  const caption = middle.locator('[data-canvas-node-title]')
  await caption.waitFor()
  assert.match(await page.locator('[data-drawing-role="first"]').innerText(), /首图\s+1-3 · 01 入场 · 站位图\s+用作 02 的底图/u)
  assert.match(await caption.innerText(), /中间图\s+1-3 · 02 对视 · 站位图\s+底图来自 01/u)
  assert.match(await page.locator('[data-drawing-role="last"]').innerText(), /最后图\s+1-3 · 03 离开 · 站位图\s+底图来自 02/u)
  assert.deepEqual(await arrows.evaluateAll(list => list.map(el => [el.dataset.sourceId, el.dataset.targetId])), [['d0','d1'],['d1','d2']])
  assert.equal(await arrows.locator('[marker-end]').count(), 2)
  assert.equal(await arrows.locator('[role="button"]').count(), 0)
  assert.equal(await page.locator('.generation-canvas-v2__edge-hit').count(), 3)
  const path = arrows.first().locator('[marker-end]')
  const original = await path.getAttribute('d')
  await page.getByRole('button', { name: '隐藏连线', exact: true }).click()
  assert.equal(await arrows.count(), 0)
  await page.getByRole('button', { name: '显示连线', exact: true }).click()
  const box = await middle.boundingBox()
  await page.mouse.move(box.x + 60, box.y + 60)
  await page.mouse.down()
  await page.mouse.move(box.x + 120, box.y + 60, { steps: 8 })
  assert.notEqual(await path.getAttribute('d'), original)
  await page.mouse.up()
  await caption.locator('[role="button"]').click()
  await caption.locator('input').fill('自定义站位')
  await caption.locator('input').press('Enter')
  assert.match(await caption.innerText(), /中间图\s+自定义站位\s+底图来自 01/u)
  await caption.locator('[data-drawing-target="d0"]').click()
  await page.locator('[data-node-id="d0"][data-selected="true"]').first().waitFor()
  const saved = await page.evaluate(() => {
    const state = interactionTest.canvas.getState()
    const snapshot = state.readDocumentSnapshot()
    state.restoreSnapshot({ ...snapshot, selectedNodeIds: [] })
    return { wires: snapshot.edges.length, names: snapshot.nodes.slice(3).map(n => n.title), calls: interactionTest.audit.generationRequests }
  })
  assert.deepEqual(saved, { wires: 3, names: ['站位', '自定义站位', '站位'], calls: 0 })
  await caption.getByText('自定义站位').waitFor()
  assert.equal(await arrows.count(), 2)
  console.log('PASS shot drawing titles, base arrows, drag preview, focus, visibility and reopening without adding model inputs')
})
