/* global window, document, localStorage, getComputedStyle, location */
import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-node-interactions.fixture.tsx', 'empty-media-nodes', async (page, { base, output }) => {
  page.setDefaultTimeout(9000)
  await page.setViewportSize({ width: 1600, height: 920 })
  await page.addInitScript(() => {
    localStorage.setItem('oxlyc:canvas:composer-pinned', 'false')
    localStorage.setItem('oxlyc.canvas-theme.v1', new URL(location.href).searchParams.get('theme'))
  })
  for (const [theme, zoom] of [['flow', 0.5], ['classic', 1]]) {
    await page.goto(`${base}/?theme=${theme}&zoom=${zoom}`)
    await page.locator(`[data-canvas-theme="${theme}"] [data-node-id="node-0"]`).waitFor()
    await page.evaluate(() => {
      const store = window.interactionTest.canvas.getState()
      store.clearSelection()
      for (const [index, kind] of ['image', 'video'].entries()) {
        store.updateNode('node-' + index, {
          kind, title: index ? '镜头 02 · 海岸' : '首帧 01 · 海岸', status: 'idle', result: undefined,
          position: { x: 120 + 640 * index, y: 240 }, size: { width: 576, height: 324 },
          meta: { imageAspectRatio: 16 / 9, previewHeight: 324, userResized: true },
        })
      }
    })
    const image = page.locator('[data-empty-media="image"]')
    const video = page.locator('[data-empty-media="video"]')
    await image.getByRole('img', { name: '图片' }).waitFor()
    await video.getByRole('img', { name: '视频' }).waitFor()
    for (const mode of ['dark', 'light']) {
      await page.evaluate(mode => { document.documentElement.dataset.mantineColorScheme = mode }, mode)
      const read = target => target.evaluate(el => ({
        color: getComputedStyle(el).backgroundColor,
        glyph: el.querySelector('svg').innerHTML,
        pointer: getComputedStyle(el).pointerEvents,
      }))
      const [photo, clip] = await Promise.all([read(image), read(video)])
      assert.notEqual(photo.color, clip.color)
      assert.notEqual(photo.glyph, clip.glyph)
      assert.equal(photo.pointer, 'none')
      assert.equal(clip.pointer, 'none')
      const left = await image.boundingBox(), right = await video.boundingBox()
      const top = Math.min(left.y, right.y)
      await page.screenshot({
        path: path.join(output, theme + '-' + mode + '.png'), animations: 'disabled',
        clip: { x: left.x - 28, y: top - 56, width: right.x + right.width - left.x + 56, height: left.height + 84 },
      })
    }
    const rect = await video.boundingBox()
    await page.mouse.click(rect.x + rect.width / 2, rect.y + rect.height / 2)
    await page.locator('[data-node-id="node-1"][data-selected="true"]').waitFor()
    assert.equal(await page.evaluate(() => window.interactionTest.audit.generationRequests), 0)
  }
  await page.goto(base + '/?theme=flow&zoom=0.3')
  await page.locator('[data-node-id="node-0"]').waitFor()
  await page.evaluate(() => {
    const nodes = Array.from({ length: 90 }, (_, i) => ({
      id: 'overview-' + i, kind: i % 2 ? 'video' : 'image', categoryId: 'shots',
      title: '预览 ' + i, position: { x: (i % 12) * 370, y: Math.floor(i / 12) * 260 },
      size: { width: 320, height: 180 }, status: 'idle', meta: { userResized: true, previewHeight: 180 },
    }))
    window.interactionTest.canvas.getState().restoreSnapshot({ nodes, edges: [], groups: [], selectedNodeIds: [] })
  })
  for (const performanceMode of [false, true]) {
    await page.evaluate(enabled => window.interactionTest.setCanvasPerformanceMode(enabled), performanceMode)
    const stage = page.locator('[data-dense-overview]')
    const selector = performanceMode ? '[data-focus-body="summary"]' : '.generation-node-invitation'
    const colors = []
    for (const kind of ['image', 'video']) {
      const target = stage.locator(selector + '[data-empty-media="' + kind + '"]').first()
      await target.waitFor()
      colors.push(await target.evaluate(element => getComputedStyle(element).backgroundColor))
    }
    assert.notEqual(...colors)
    await page.screenshot({ path: path.join(output, performanceMode ? 'performance.png' : 'overview.png'), animations: 'disabled' })
  }
  console.log('PASS: empty media, selection, both themes, light/dark and dense overview with performance mode on/off.')
})
