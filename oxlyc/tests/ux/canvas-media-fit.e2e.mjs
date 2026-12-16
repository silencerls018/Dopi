/* global window, document */
import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-node-interactions.fixture.tsx', 'canvas-media-fit', async (page, { base, output }) => {
  await page.setViewportSize({ width: 1520, height: 880 })
  await page.goto(base)
  await page.locator('[data-node-id="node-0"]').waitFor()
  await page.evaluate(() => {
    window.raster = (width, height, fill = '#557f82') => {
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const context = canvas.getContext('2d')
      context.fillStyle = fill
      context.fillRect(0, 0, width, height)
      return canvas.toDataURL()
    }
    const { canvas } = window.interactionTest
    const nodes = ['new', 'resized', 'preview', 'stale'].map((id, i) => ({
      id, kind: 'image', categoryId: 'shots', title: id, status: 'idle',
      position: { x: 20 + 650 * (i % 2), y: 10 + 360 * Math.floor(i / 2) },
      size: { width: 340, height: 280 },
      meta: i === 1 ? { userResized: true, previewHeight: 280 } : i === 3 ? { imageWidth: 500, imageHeight: 500 } : {},
    }))
    canvas.getState().restoreSnapshot({ nodes, edges: [], groups: [], selectedNodeIds: [] })
    const url = window.raster(1600, 900)
    const thumbnailUrl = window.raster(320, 180)
    for (const { id } of nodes) canvas.getState().addNodeResult(id, {
      id: 'wide-' + id, type: 'image', url, createdAt: 1, ...(['preview', 'stale'].includes(id) && { thumbnailUrl }),
      ...(id === 'stale' && { width: 1600, height: 900 }),
    })
  })
  const metrics = () => page.evaluate(() => window.interactionTest.canvas.getState().nodes.map(n => {
    const el = document.querySelector('[data-node-id="' + n.id + '"] .generation-canvas-v2-node__preview')
    const bitmap = el?.querySelector('canvas[data-node-preview-bitmap]')
    const r = el?.getBoundingClientRect()
    return { id: n.id, width: r?.width, height: r?.height, original: [n.meta.imageWidth, n.meta.imageHeight],
      alpha: bitmap?.getContext('2d').getImageData(Math.floor(bitmap.width / 2), 4, 1, 1).data[3] }
  }))
  await page.waitForFunction(() => [...document.querySelectorAll('[data-focus-body="preview"]')].filter(el =>
    el.querySelector('canvas[data-node-preview-bitmap][data-natural-width]') || el.querySelector('img')?.naturalWidth).length === 4, null, { timeout: 8000 })
  await page.waitForTimeout(360)
  const measured = await metrics()
  console.log('Width and height', measured.map(({ id, width, height }) => [id, width, height]))
  await page.screenshot({ path: path.join(output, 'frames.png') })
  for (const { id, width, height, alpha } of measured) {
    assert.ok(Math.abs(height - width * 9 / 16) < 1, id)
    if (alpha !== undefined) assert.equal(alpha, 255, id)
  }
  assert.equal(measured.find(n => n.id === 'resized').width, 340)

  // Swap between history items without waiting for a new model request.
  await page.evaluate(() => {
    const state = window.interactionTest.canvas.getState()
    state.addNodeResult('new', { id: 'portrait', type: 'image', url: window.raster(540, 960), createdAt: 2 })
  })
  await page.waitForFunction(() => window.interactionTest.canvas.getState().nodes[0].meta.imageWidth === 540)
  const portrait = (await metrics())[0]
  assert.ok(Math.abs(portrait.width / portrait.height - 9 / 16) < 0.002)
  await page.evaluate(() => {
    const state = window.interactionTest.canvas.getState()
    const prev = state.nodes[0].history.find(entry => entry.id === 'wide-new')
    state.updateNode('new', { result: prev })
  })
  await page.waitForFunction(() => window.interactionTest.canvas.getState().nodes[0].meta.imageWidth === 1600)
  const restored = (await metrics())[0]
  assert.equal(restored.height, measured[0].height)

  // A reduced-resolution preview can supply a ratio without faking source pixels.
  await page.evaluate(() => {
    const state = window.interactionTest.canvas.getState()
    state.addNodeResult('preview', { id: 'tiny-preview', type: 'image', url: window.raster(900, 1600),
      thumbnailUrl: window.raster(90, 160), createdAt: 3 })
  })
  await page.waitForFunction(() => {
    const node = window.interactionTest.canvas.getState().nodes[2]
    return node.meta.imageWidth === 900 || node.meta.imageAspectRatio === 9 / 16
  })
  const thumbnail = (await metrics())[2]
  assert.notEqual(thumbnail.original[0], 90)
  assert.ok(Math.abs(thumbnail.width / thumbnail.height - 9 / 16) < 0.002)

  // A deliberately mismatched next-generation setting cannot change this image.
  await page.evaluate(() => {
    const state = window.interactionTest.canvas.getState()
    const item = state.nodes.find(n => n.id === 'resized')
    state.restoreSnapshot({ nodes: [{ ...item, position: { x: 360, y: 230 },
      meta: { ...item.meta, aspect_ratio: '9:16' } }], edges: [], groups: [] })
    state.selectNode('resized')
  })
  const drag = async (direction, amount) => {
    const grip = page.locator('[data-node-id="resized"] .generation-canvas-v2-node__resize-zone--' + direction)
    await grip.waitFor({ timeout: 5000 })
    const rect = await grip.boundingBox()
    const x = rect.x + rect.width * (rect.width > 40 ? 0.35 : 0.5)
    const y = rect.y + rect.height * (rect.height > 40 ? 0.35 : 0.5)
    await page.mouse.move(x, y)
    await page.mouse.down()
    const dx = direction === 'w' ? -amount : direction === 'e' ? amount : 0
    const dy = direction.includes('n') ? -amount : direction.includes('s') ? amount : 0
    await page.mouse.move(x + dx, y + dy, { steps: 4 })
    await page.mouse.up()
    const size = await page.evaluate(() => window.interactionTest.canvas.getState().nodes[0].size)
    const measured = (await metrics())[0]
    assert.ok(Math.abs(size.width / size.height - 16 / 9) < 0.00001, direction)
    assert.ok(Math.abs(measured.width - size.width) < 1 && Math.abs(measured.height - size.height) < 1, direction)
    return size.width
  }
  let last = 340
  for (const direction of ['e', 'w', 's', 'n', 'se', 'sw', 'ne', 'nw']) {
    const next = await drag(direction, 16)
    assert.ok(next > last, direction + ' did not resize')
    last = next
  }
  assert.equal(await drag('e', 440), 680)
  assert.equal(await drag('e', -500), 240)
  console.log('PASS all eight resize handles and size limits keep the actual image ratio')

  await page.evaluate(async () => {
    const { canvas, setCanvasPerformanceMode } = window.interactionTest
    const url = 'oxlyc-local://asset/project/generated.png'
    window.oxlycDesktop.previewCache.lookup = async requests => requests.map(() => ({
      url: window.raster(320, 180), width: 3840, height: 2160,
    }))
    await setCanvasPerformanceMode(true)
    canvas.getState().restoreSnapshot({ nodes: [{
      id: 'cached', kind: 'image', categoryId: 'shots', title: '缓存预览', status: 'success',
      position: { x: 10, y: 10 }, size: { width: 340, height: 280 }, meta: {},
      result: { id: 'cached-image', type: 'image', url, createdAt: 4 },
    }], edges: [], groups: [], selectedNodeIds: [] })
  })
  await page.waitForFunction(() => window.interactionTest.canvas.getState().nodes[0].meta.imageWidth === 3840, null, { timeout: 8000 })
  const cached = (await metrics())[0]
  assert.deepEqual(cached.original, [3840, 2160])
  assert.ok(Math.abs(cached.height - cached.width * 9 / 16) < 1)
  assert.equal(await page.evaluate(() => window.interactionTest.audit.generationRequests), 0)
  // Reopen an old project at low zoom. The overview must not need a click or
  // a full-resolution download to size the first image.
  await page.goto(base + '?zoom=0.45')
  await page.locator('[data-node-id="node-0"]').waitFor()
  await page.evaluate(async () => {
    await window.interactionTest.setCanvasPerformanceMode(true)
    const sample = document.createElement('canvas')
    sample.width = 160
    sample.height = 90
    const nodes = Array.from({ length: 85 }, (_, index) => ({
      id: 'overview-' + index, kind: 'image', categoryId: 'shots', title: '图片', status: 'success',
      position: { x: 10 + 650 * index, y: 30 }, size: { width: 340, height: 280 }, meta: {},
      result: { id: 'item-' + index, type: 'image', url: '/image/' + index + '.png', thumbnailUrl: sample.toDataURL(), createdAt: 1 },
    }))
    window.interactionTest.canvas.getState().restoreSnapshot({ nodes, edges: [], groups: [], selectedNodeIds: [] })
  })
  await page.locator('[data-node-id="overview-0"][data-render-mode="lightweight"]').waitFor({ timeout: 6000 })
  await page.waitForFunction(() => window.interactionTest.canvas.getState().nodes[0].meta.imageAspectRatio === 16 / 9,
    null, { timeout: 6000 })
  const overview = (await metrics())[0]
  assert.deepEqual(overview.original, [undefined, undefined])
  assert.ok(Math.abs(overview.height - overview.width * 9 / 16) < 1)
  assert.equal(await page.evaluate(() => window.interactionTest.audit.generationRequests), 0)
  console.log('PASS generated frames, manual width, history changes, thumbnails, performance mode and overview')
}, { vite: true })
