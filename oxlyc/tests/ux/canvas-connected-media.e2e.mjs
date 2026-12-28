/* global interactionTest */
import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-node-interactions.fixture.tsx', 'canvas-connected-media', async (page, { base, output }) => {
  await page.setViewportSize({ width: 1600, height: 1000 })
  await page.route('**/*', route => route.request().url().startsWith(base) ? route.continue() : route.abort())
  await page.route(`${base}/image/source-*.png`, route => {
    const [, width, height] = route.request().url().match(/source-(\d+)x(\d+)\.png$/)
    return route.fulfill({ contentType: 'image/svg+xml', body:
      `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#315262"/></svg>` })
  })
  await page.goto(base)
  await page.locator('[data-node-id="node-0"]').waitFor()
  const menu = page.locator('.generation-canvas-v2__connection-create-menu')
  const node = id => page.locator(`.generation-canvas-v2-node[data-node-id="${id}"]`)

  async function addFromImage(categoryId, kind, width, height, sourceKind = 'asset', delayed = false) {
    const imageReady = Promise.withResolvers()
    if (delayed) {
      await page.route(`${base}/image/source-${width}x${height}.png`, async route => {
        await imageReady.promise
        await route.fallback()
      })
    }
    await page.evaluate(({ categoryId, width, height, sourceKind, delayed }) => {
      const url = `/image/source-${width}x${height}.png`
      const source = {
        id: 'source', kind: sourceKind, categoryId, title: '原图', prompt: '', status: 'success',
        meta: { aspect_ratio: '1:1' }, // The next generation setting can differ from the actual artwork.
        position: { x: 100, y: 140 }, result: { id: 'original', type: 'image', url, createdAt: 1, ...(!delayed && { width, height }) },
      }
      interactionTest.workbench.setState({ activeCategoryId: categoryId, categoryViewports: {
        [categoryId]: { zoom: 1, offset: { x: 100, y: 120 } },
      } })
      const store = interactionTest.canvas.getState()
      store.restoreSnapshot({ nodes: [source], edges: [], groups: [], selectedNodeIds: [] })
      store.selectNode(source.id)
    }, { categoryId, width, height, sourceKind, delayed })

    const handle = node('source').locator('.generation-canvas-v2-node__magnetic-handle[data-side="right"]')
    await page.locator('[data-viewport-ready="true"]').waitFor()
    await handle.hover()
    await page.mouse.down()
    await page.mouse.move(900, 260, { steps: 12 })
    await page.mouse.up()
    await menu.waitFor()
    const choices = await menu.locator('[data-node-kind]').evaluateAll(items => items.map(item => item.dataset.nodeKind))
    for (const choice of ['image', 'video', 'whiteboard']) assert.ok(choices.includes(choice), choices.join(', '))
    if (kind === 'video') await page.screenshot({ path: path.join(output, `${categoryId}-menu.png`) })
    await menu.locator(`[data-node-kind="${kind}"]`).click()
    const { created, edges } = await page.evaluate(() => {
      const { nodes, edges } = interactionTest.canvas.getState()
      return { created: nodes.find(item => item.id !== 'source'), edges }
    })
    assert.equal(created.kind, kind)
    assert.equal(created.categoryId, categoryId)
    assert.deepEqual(edges.map(edge => [edge.source, edge.target]), [['source', created.id]])
    if (kind === 'video') assert.equal(edges[0].mode, 'first_frame')
    if (delayed) {
      imageReady.resolve()
      await page.waitForFunction(({ id, ratio }) => {
        const target = interactionTest.canvas.getState().nodes.find(item => item.id === id)
        return target.meta.linkedImageAspectRatio === ratio
      }, { id: created.id, ratio: width / height }, { timeout: 5000 })
    }
    const source = await node('source').boundingBox()
    assert.ok(source, 'Adding a different media kind must keep the existing source on screen')
    await node(created.id).waitFor()
    const references = node(created.id).locator('[data-asset-reference-tile], .node-inline-composer__thumbnail')
    await references.first().waitFor()
    const target = await node(created.id).boundingBox()
    await page.screenshot({ path: path.join(output, `${categoryId}-${kind}.png`) })
    console.log(categoryId, kind, choices, source, target)
    assert.ok(Math.abs(target.width - target.height * width / height) < 1, 'Keep the source aspect ratio')
    assert.ok(Math.abs(target.width - source.width) < 1 && Math.abs(target.height - source.height) < 1, 'Use the regular media size')
    if (width / height === 16 / 9) assert.ok(Math.abs(target.width - 520) < 1)
    if (kind === 'video' && page.url().includes('videoModel')) {
      await page.waitForFunction(id => {
        const target = interactionTest.canvas.getState().nodes.find(item => item.id === id)
        return target.meta?.archetype?.modeId === 'i2v' && target.meta?.aspect_ratio === '9:16'
      }, created.id, { timeout: 5000 })
      assert.match(await node(created.id).locator('[data-inline-summary]').innerText(), /9:16/)
      assert.equal(await references.count(), 1)
    } else if (kind === 'video') {
      const preview = node(created.id).locator('[data-focus-body="preview"]')
      assert.ok(await preview.isVisible())
      assert.doesNotMatch(await preview.innerText(), /等待其生成完成|作为首帧/)
      const frames = node(created.id).locator('[data-asset-reference-singles]')
      // The static thumbnail paints first, then the full reference editor.
      await frames.first().waitFor({ state: 'visible', timeout: 5000 })
      assert.equal(await frames.locator('[data-asset-reference-tile]').count(), 1)
      assert.match(await frames.locator('[data-add-asset]').getAttribute('aria-label'), /尾帧/)
      assert.equal(await references.count(), 1, 'A filled first frame should appear only once in the reference panel')
    }
  }

  await addFromImage('cast', 'image', 1600, 900)
  await addFromImage('cast', 'video', 1600, 900)
  await addFromImage('shots', 'image', 900, 1200, 'image')
  await addFromImage('scene', 'image', 540, 960)
  await addFromImage('custom-board', 'image', 800, 800)
  await addFromImage('custom-delayed', 'image', 1024, 768, 'asset', true)
  await addFromImage('prop', 'image', 800, 620)
  await page.mouse.click(480, 810, { button: 'right' })
  const context = page.locator('.generation-canvas-v2__context-node-menu')
  await context.waitFor()
  assert.equal(await context.locator('[data-node-kind="video"]').count(), 0)
  assert.equal(await page.evaluate(() => interactionTest.audit.generationRequests), 0)

  await page.goto(base + '?videoModel')
  await page.locator('[data-node-id="node-0"]').waitFor()
  await addFromImage('scene', 'video', 900, 1600)
  assert.equal(await page.evaluate(() => interactionTest.audit.generationRequests), 0)
})
